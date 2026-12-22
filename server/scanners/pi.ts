import { homedir } from "node:os";
import { basename, join } from "node:path";
import type { StoredCallRow } from "../sqlite";
import type { ProviderScanResult, ScanRunContext } from "./types";
import {
  cleanPromptPreview,
  computeTps,
  extractUserText,
  num,
  parseTs,
  plausibleEstimatedLatencyMs,
  readNewLines,
  walkFiles,
} from "./util";

export const PI_PROVIDER = "pi";
export const OMP_PROVIDER = "omp";

function piRoots(env: NodeJS.ProcessEnv): string[] {
  const home = homedir();
  const roots: string[] = [];
  if (env.PI_CODING_AGENT_SESSION_DIR?.trim()) roots.push(env.PI_CODING_AGENT_SESSION_DIR.trim());
  const base = env.PI_CODING_AGENT_DIR?.trim() || join(home, ".pi", "agent");
  roots.push(join(base, "sessions"));
  return [...new Set(roots)];
}

function ompRoots(env: NodeJS.ProcessEnv): string[] {
  const home = homedir();
  const roots: string[] = [];
  const cfg = env.PI_CONFIG_DIR?.trim() || ".omp";
  const profile = env.OMP_PROFILE?.trim() || env.PI_PROFILE?.trim();
  if (profile) {
    roots.push(join(home, cfg, "profiles", profile, "agent", "sessions"));
  }
  roots.push(join(home, cfg, "agent", "sessions"));
  const xdg = env.XDG_DATA_HOME?.trim() || join(home, ".local", "share");
  roots.push(join(xdg, "omp", "sessions"));
  return [...new Set(roots)];
}

async function scanPiLike(
  ctx: ScanRunContext,
  provider: string,
  roots: string[],
): Promise<ProviderScanResult> {
  const { files, errors } = await walkFiles(roots, (n) => n.endsWith(".jsonl"));
  let scanned = 0;
  let upserted = 0;

  for (const filePath of files) {
    if (ctx.shouldStop()) break;
    const cp = ctx.fullRescan ? null : ctx.store.getCheckpoint(filePath);
    const meta = parseMeta(cp?.metaJson);
    const base = basename(filePath);
    const us = base.lastIndexOf("_");
    const session = (us >= 0 ? base.slice(us + 1) : base).replace(/\.jsonl$/i, "");
    const rows: StoredCallRow[] = [];

    const readRes = await readNewLines(filePath, cp?.byteOffset ?? 0, (line) => {
      if (
        !line.includes('"session"') &&
        !line.includes('"message"') &&
        !line.includes('"thinking_level_change"')
      ) {
        return;
      }
      let entry: Record<string, unknown>;
      try {
        entry = JSON.parse(line) as Record<string, unknown>;
      } catch {
        return;
      }
      const entryTs = parseTs(entry.timestamp);

      if (entry.type === "session" && typeof entry.cwd === "string" && entry.cwd) {
        meta.cwd = entry.cwd;
        return;
      }
      if (entry.type === "thinking_level_change" && typeof entry.thinkingLevel === "string") {
        meta.thinkingLevel = entry.thinkingLevel;
        return;
      }
      if (entry.type !== "message") return;
      const msg = entry.message as Record<string, unknown> | undefined;
      if (!msg || typeof msg !== "object") return;

      if (msg.role === "user" || msg.role === "toolResult") {
        if (msg.role === "user") {
          const preview = cleanPromptPreview(extractUserText(msg.content));
          if (preview) meta.prompt = preview;
        }
        if (Number.isFinite(entryTs)) meta.lastTriggerTs = entryTs;
        return;
      }

      if (msg.role !== "assistant") return;
      const usage = msg.usage as Record<string, unknown> | undefined;
      if (!usage || typeof usage !== "object" || !Number.isFinite(entryTs)) return;

      const model = typeof msg.model === "string" && msg.model ? msg.model : "unknown";
      const input = num(usage.input);
      const output = num(usage.output);
      const cacheRead = num(usage.cacheRead);
      const cacheWrite = num(usage.cacheWrite);
      const reasoning = num(usage.reasoning);
      if (input + output + cacheRead + cacheWrite === 0) return;

      const costObj = usage.cost as Record<string, unknown> | undefined;
      const cost = num(costObj?.total);
      const entryId = typeof entry.id === "string" && entry.id ? entry.id : "";
      const callKey = entryId
        ? `${provider}:${entryId}@${entryTs}`
        : `${provider}:${entryTs}|${model}|${input}|${output}|${cacheRead}|${cacheWrite}`;

      const durMs =
        meta.lastTriggerTs > 0 ? plausibleEstimatedLatencyMs(entryTs - meta.lastTriggerTs) : null;
      const tps = computeTps(output, durMs);

      rows.push({
        callKey,
        ts: entryTs,
        provider,
        model,
        thinkingLevel: meta.thinkingLevel,
        sessionId: session,
        parentSessionId: null,
        isSubagent: false,
        cwd: meta.cwd,
        promptPreview: meta.prompt,
        input,
        output,
        cacheRead,
        cacheWrite,
        cacheWriteLong: 0,
        reasoning,
        reportedCostUsd: cost,
        ttftMs: null,
        ttfatMs: null,
        durationMs: durMs,
        toolDurationMs: null,
        toolCount: 0,
        tps,
        speedFidelity: durMs != null ? "estimated" : "none",
        compacted: false,
        sourceFile: filePath,
      });
      meta.lastTriggerTs = entryTs;
    });

    if (!readRes) continue;
    if ("error" in readRes) {
      errors.push({ source: filePath, message: readRes.error });
      continue;
    }

    if (rows.length > 0) upserted += ctx.store.upsertCalls(rows);
    ctx.store.setCheckpoint({
      filePath,
      provider,
      size: readRes.size,
      mtimeMs: readRes.mtimeMs,
      byteOffset: readRes.offset,
      metaJson: JSON.stringify(meta),
      lastScanAt: Date.now(),
    });
    scanned += 1;
  }

  return { provider, filesScanned: scanned, rowsUpserted: upserted, errors };
}

export function scanPi(ctx: ScanRunContext): Promise<ProviderScanResult> {
  return scanPiLike(ctx, PI_PROVIDER, piRoots(ctx.env));
}

export function scanOmp(ctx: ScanRunContext): Promise<ProviderScanResult> {
  return scanPiLike(ctx, OMP_PROVIDER, ompRoots(ctx.env));
}

function parseMeta(raw?: string): {
  cwd: string;
  prompt: string;
  thinkingLevel: string | null;
  lastTriggerTs: number;
} {
  const empty = { cwd: "", prompt: "", thinkingLevel: null, lastTriggerTs: 0 };
  if (!raw) return empty;
  try {
    return { ...empty, ...(JSON.parse(raw) as Partial<typeof empty>) };
  } catch {
    return empty;
  }
}
