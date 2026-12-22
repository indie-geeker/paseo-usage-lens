import { homedir } from "node:os";
import { basename, join } from "node:path";
import type { StoredCallRow } from "../sqlite";
import type { ProviderScanResult, ScanRunContext } from "./types";
import {
  cleanPromptPreview,
  computeTps,
  extractUserText,
  isSubagentPath,
  num,
  parseTs,
  plausibleEstimatedLatencyMs,
  readNewLines,
  walkFiles,
} from "./util";

export const CLAUDE_PROVIDER = "claude";

export function claudeRoots(env: NodeJS.ProcessEnv = process.env): string[] {
  const home = homedir();
  const override = env.CLAUDE_CONFIG_DIR?.trim();
  if (override) {
    return [
      ...new Set(
        override
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
          .map((p) => (p.endsWith("/projects") || p.endsWith("\\projects") ? p : join(p, "projects"))),
      ),
    ];
  }
  return [
    ...new Set([
      join(home, ".claude", "projects"),
      join(env.XDG_CONFIG_HOME?.trim() || join(home, ".config"), "claude", "projects"),
    ]),
  ];
}

export async function scanClaude(ctx: ScanRunContext): Promise<ProviderScanResult> {
  const { files, errors } = await walkFiles(claudeRoots(ctx.env), (n) => n.endsWith(".jsonl"));
  let scanned = 0;
  let upserted = 0;

  for (const filePath of files) {
    if (ctx.shouldStop()) break;
    const cp = ctx.fullRescan ? null : ctx.store.getCheckpoint(filePath);
    const meta = parseMeta(cp?.metaJson);
    const rows: StoredCallRow[] = [];
    const subagentFile = isSubagentPath(filePath);
    const subagentStem = basename(filePath).replace(/\.jsonl$/i, "") || "sub";

    let lastUserTs = meta.lastUserTs;
    let firstAssistantAfterUserTs = meta.firstAssistantAfterUserTs;
    let lastPrompt = meta.lastPrompt;
    let lastCwd = meta.lastCwd;
    let parentSessionId = meta.parentSessionId;
    const seenInFile = new Map<string, StoredCallRow>();

    const readRes = await readNewLines(filePath, cp?.byteOffset ?? 0, (line) => {
      if (!line.includes('"type"')) return;
      let entry: Record<string, unknown>;
      try {
        entry = JSON.parse(line) as Record<string, unknown>;
      } catch {
        return;
      }

      const cwd = typeof entry.cwd === "string" && entry.cwd ? entry.cwd : lastCwd;
      if (cwd) lastCwd = cwd;
      const entryTs = parseTs(entry.timestamp);

      if (entry.type === "user") {
        const msg = entry.message as Record<string, unknown> | undefined;
        const preview = cleanPromptPreview(extractUserText(msg?.content));
        if (preview) lastPrompt = preview;
        if (Number.isFinite(entryTs)) {
          lastUserTs = entryTs;
          firstAssistantAfterUserTs = 0;
        }
        return;
      }

      if (entry.type !== "assistant") return;
      const msg = entry.message as Record<string, unknown> | undefined;
      const usage = msg?.usage as Record<string, unknown> | undefined;
      if (!msg || !usage) return;
      if (!Number.isFinite(entryTs)) return;

      const model = typeof msg.model === "string" && msg.model ? msg.model : "unknown";
      if (model === "<synthetic>") return;

      const input = num(usage.input_tokens);
      const output = num(usage.output_tokens);
      const cacheRead = num(usage.cache_read_input_tokens);
      const cacheWrite = num(usage.cache_creation_input_tokens);
      const cacheCreation = usage.cache_creation as Record<string, unknown> | undefined;
      const cacheWriteLong = num(cacheCreation?.ephemeral_1h_input_tokens);
      const outDetails = usage.output_tokens_details as Record<string, unknown> | undefined;
      const reasoning = num(outDetails?.thinking_tokens);
      if (input + output + cacheRead + cacheWrite === 0) return;

      const sid = typeof entry.sessionId === "string" ? entry.sessionId : "";
      const isSidechain = Boolean(entry.isSidechain) || subagentFile;
      if (isSidechain && !parentSessionId && sid) {
        parentSessionId = sid;
      }

      const msgId = typeof msg.id === "string" && msg.id ? msg.id : "";
      const reqId = typeof entry.requestId === "string" && entry.requestId ? entry.requestId : "";
      const dedupId = msgId || reqId || `${sid}@${entryTs}@${output}`;
      const callKey = `claude:${dedupId}`;

      const reportedCost = num(entry.costUSD);
      const estDurMs = lastUserTs > 0 ? plausibleEstimatedLatencyMs(entryTs - lastUserTs) : null;
      // Only attribute estimated TTFT to the first assistant chunk after a user prompt
      let estTtftMs: number | null = null;
      if (lastUserTs > 0 && firstAssistantAfterUserTs === 0) {
        firstAssistantAfterUserTs = entryTs;
        estTtftMs = estDurMs;
      }
      const tps = computeTps(output, estDurMs);

      const row: StoredCallRow = {
        callKey,
        ts: entryTs,
        provider: CLAUDE_PROVIDER,
        model,
        thinkingLevel: null,
        sessionId: subagentFile ? `${sid}:sub:${subagentStem}` : sid,
        parentSessionId: subagentFile ? sid : null,
        isSubagent: isSidechain,
        cwd: lastCwd,
        promptPreview: lastPrompt,
        input,
        output,
        cacheRead,
        cacheWrite,
        cacheWriteLong,
        reasoning,
        reportedCostUsd: reportedCost,
        ttftMs: estTtftMs,
        ttfatMs: null,
        durationMs: estDurMs,
        toolDurationMs: null,
        toolCount: 0,
        tps,
        speedFidelity: estTtftMs != null || estDurMs != null ? "estimated" : "none",
        compacted: false,
        sourceFile: filePath,
      };

      const prev = seenInFile.get(callKey);
      if (!prev) {
        seenInFile.set(callKey, row);
      } else if (row.output + row.input >= prev.output + prev.input) {
        seenInFile.set(callKey, {
          ...row,
          ttftMs: prev.ttftMs ?? row.ttftMs,
        });
      }
    });

    if (!readRes) continue;
    if ("error" in readRes) {
      errors.push({ source: filePath, message: readRes.error });
      continue;
    }

    for (const r of seenInFile.values()) rows.push(r);
    if (rows.length > 0) {
      upserted += ctx.store.upsertCalls(rows);
    }

    ctx.store.setCheckpoint({
      filePath,
      provider: CLAUDE_PROVIDER,
      size: readRes.size,
      mtimeMs: readRes.mtimeMs,
      byteOffset: readRes.offset,
      metaJson: JSON.stringify({
        lastUserTs,
        firstAssistantAfterUserTs,
        lastPrompt,
        lastCwd,
        parentSessionId,
      }),
      lastScanAt: Date.now(),
    });
    scanned += 1;
  }

  return { provider: CLAUDE_PROVIDER, filesScanned: scanned, rowsUpserted: upserted, errors };
}

function parseMeta(raw?: string): {
  lastUserTs: number;
  firstAssistantAfterUserTs: number;
  lastPrompt: string;
  lastCwd: string;
  parentSessionId: string | null;
} {
  const empty = {
    lastUserTs: 0,
    firstAssistantAfterUserTs: 0,
    lastPrompt: "",
    lastCwd: "",
    parentSessionId: null,
  };
  if (!raw) return empty;
  try {
    const d = JSON.parse(raw) as Record<string, unknown>;
    return {
      lastUserTs: typeof d.lastUserTs === "number" ? d.lastUserTs : 0,
      firstAssistantAfterUserTs:
        typeof d.firstAssistantAfterUserTs === "number" ? d.firstAssistantAfterUserTs : 0,
      lastPrompt: typeof d.lastPrompt === "string" ? d.lastPrompt : "",
      lastCwd: typeof d.lastCwd === "string" ? d.lastCwd : "",
      parentSessionId: typeof d.parentSessionId === "string" ? d.parentSessionId : null,
    };
  } catch {
    return empty;
  }
}
