import { homedir } from "node:os";
import { join } from "node:path";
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

export const CODEBUDDY_PROVIDER = "codebuddy";

function sumDetail(v: unknown, field: string): number {
  if (Array.isArray(v)) {
    return v.reduce((sum, item) => {
      if (item && typeof item === "object") return sum + num((item as Record<string, unknown>)[field]);
      return sum;
    }, 0);
  }
  if (v && typeof v === "object") return num((v as Record<string, unknown>)[field]);
  return 0;
}

export async function scanCodebuddy(ctx: ScanRunContext): Promise<ProviderScanResult> {
  const home = homedir();
  const base = ctx.env.CODEBUDDY_CONFIG_DIR?.trim() || join(home, ".codebuddy");
  const roots = [...new Set([join(base, "projects"), join(home, ".config", "codebuddy", "projects")])];
  const { files, errors } = await walkFiles(roots, (n) => n.endsWith(".jsonl"));
  let scanned = 0;
  let upserted = 0;

  for (const filePath of files) {
    if (ctx.shouldStop()) break;
    const cp = ctx.fullRescan ? null : ctx.store.getCheckpoint(filePath);
    const meta = parseMeta(cp?.metaJson);
    const isSubagent = isSubagentPath(filePath);
    const rows: StoredCallRow[] = [];

    const readRes = await readNewLines(filePath, cp?.byteOffset ?? 0, (line) => {
      if (!line.includes('"usage"') && !line.includes('"role"')) return;
      let entry: Record<string, unknown>;
      try {
        entry = JSON.parse(line) as Record<string, unknown>;
      } catch {
        return;
      }
      const ts = parseTs(entry.timestamp);
      const nested = entry.message as Record<string, unknown> | undefined;
      const role = entry.role ?? nested?.role;
      if (role === "user") {
        const preview = cleanPromptPreview(extractUserText(entry.content ?? nested?.content));
        if (preview) meta.prompt = preview;
        if (Number.isFinite(ts)) meta.lastUserTs = ts;
        return;
      }

      const pd = entry.providerData as Record<string, unknown> | undefined;
      const usage = pd?.usage as Record<string, unknown> | undefined;
      if (!pd || !usage || !Number.isFinite(ts)) return;

      const inputTotal = num(usage.inputTokens);
      const cacheRead = Math.min(sumDetail(usage.inputTokensDetails, "cached_tokens"), inputTotal);
      const input = inputTotal - cacheRead;
      const output = num(usage.outputTokens);
      const reasoning = sumDetail(usage.outputTokensDetails, "reasoning_tokens");
      if (input + output + cacheRead === 0) return;

      const model =
        (typeof pd.model === "string" && pd.model) ||
        (typeof pd.requestModelId === "string" && pd.requestModelId) ||
        "unknown";
      const sid = typeof entry.sessionId === "string" ? entry.sessionId : "codebuddy";
      const cwd = typeof entry.cwd === "string" ? entry.cwd : "";
      const durMs = meta.lastUserTs > 0 ? plausibleEstimatedLatencyMs(ts - meta.lastUserTs) : null;

      rows.push({
        callKey: `codebuddy:${sid}@${ts}@${input}@${output}@${cacheRead}`,
        ts,
        provider: CODEBUDDY_PROVIDER,
        model,
        thinkingLevel: null,
        sessionId: sid,
        parentSessionId: null,
        isSubagent,
        cwd,
        promptPreview: meta.prompt,
        input,
        output,
        cacheRead,
        cacheWrite: 0,
        cacheWriteLong: 0,
        reasoning,
        reportedCostUsd: 0,
        ttftMs: null,
        ttfatMs: null,
        durationMs: durMs,
        toolDurationMs: null,
        toolCount: 0,
        tps: computeTps(output, durMs),
        speedFidelity: durMs != null ? "estimated" : "none",
        compacted: false,
        sourceFile: filePath,
      });
      meta.lastUserTs = ts;
    });

    if (!readRes) continue;
    if ("error" in readRes) {
      errors.push({ source: filePath, message: readRes.error });
      continue;
    }

    if (rows.length > 0) upserted += ctx.store.upsertCalls(rows);
    ctx.store.setCheckpoint({
      filePath,
      provider: CODEBUDDY_PROVIDER,
      size: readRes.size,
      mtimeMs: readRes.mtimeMs,
      byteOffset: readRes.offset,
      metaJson: JSON.stringify(meta),
      lastScanAt: Date.now(),
    });
    scanned += 1;
  }

  return { provider: CODEBUDDY_PROVIDER, filesScanned: scanned, rowsUpserted: upserted, errors };
}

function parseMeta(raw?: string): { prompt: string; lastUserTs: number } {
  const empty = { prompt: "", lastUserTs: 0 };
  if (!raw) return empty;
  try {
    return { ...empty, ...(JSON.parse(raw) as Partial<typeof empty>) };
  } catch {
    return empty;
  }
}
