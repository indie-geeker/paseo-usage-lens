import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { StoredCallRow } from "../sqlite";
import type { ProviderScanResult, ScanRunContext } from "./types";
import {
  clipText,
  computeTps,
  isSubagentPath,
  num,
  parseTs,
  plausibleEstimatedLatencyMs,
  readNewLines,
  walkFiles,
} from "./util";

export const MUSE_PROVIDER = "muse";

export async function scanMuse(ctx: ScanRunContext): Promise<ProviderScanResult> {
  const dataHome = ctx.env.XDG_DATA_HOME?.trim() || join(homedir(), ".local", "share");
  const root = join(dataHome, "muse", "sessions");
  const { files, errors } = await walkFiles([root], (n) => n === "session.jsonl");
  let scanned = 0;
  let upserted = 0;

  for (const filePath of files) {
    if (ctx.shouldStop()) break;
    const cp = ctx.fullRescan ? null : ctx.store.getCheckpoint(filePath);
    const meta = parseMeta(cp?.metaJson);
    const sessionId = basename(dirname(filePath)) || "muse";
    const isSubagent = isSubagentPath(filePath);
    const rows: StoredCallRow[] = [];

    const readRes = await readNewLines(filePath, cp?.byteOffset ?? 0, (line) => {
      if (!line.includes('"model_completed"') && !line.includes('"session_started"') && !line.includes('"user_message"')) {
        return;
      }
      let entry: Record<string, unknown>;
      try {
        entry = JSON.parse(line) as Record<string, unknown>;
      } catch {
        return;
      }
      const ts = parseTs(entry.recorded_at ?? entry.timestamp);
      const kind = entry.event_type ?? entry.type;
      const payload = (entry.payload && typeof entry.payload === "object"
        ? entry.payload
        : entry) as Record<string, unknown>;

      if (kind === "session_started" && typeof payload.cwd === "string") {
        meta.cwd = payload.cwd;
        return;
      }
      if (kind === "user_message") {
        const text = clipText(payload.text ?? payload.content ?? "", 120);
        if (text) meta.prompt = text;
        if (Number.isFinite(ts)) meta.lastUserTs = ts;
        return;
      }
      if (kind !== "model_completed" || !Number.isFinite(ts)) return;

      const usage = (payload.usage && typeof payload.usage === "object"
        ? payload.usage
        : payload) as Record<string, unknown>;
      const rawInput = num(usage.input_tokens);
      const cacheRead = Math.min(rawInput, num(usage.cache_read_tokens) || num(usage.cached_tokens));
      const input = Math.max(0, rawInput - cacheRead);
      const output = num(usage.output_tokens);
      const cacheWrite = num(usage.cache_write_tokens) || num(usage.cache_creation_tokens);
      const reasoning = num(usage.reasoning_tokens);
      if (input + output + cacheRead + cacheWrite === 0) return;

      const model =
        (typeof payload.model === "string" && payload.model) ||
        (typeof usage.model === "string" && usage.model) ||
        "unknown";
      const dedup =
        (typeof payload.source_run_record_id === "string" && payload.source_run_record_id) ||
        (typeof entry.id === "string" && entry.id) ||
        `${sessionId}@${ts}@${output}`;

      const durMs = meta.lastUserTs > 0 ? plausibleEstimatedLatencyMs(ts - meta.lastUserTs) : null;
      rows.push({
        callKey: `muse:${dedup}`,
        ts,
        provider: MUSE_PROVIDER,
        model,
        thinkingLevel: null,
        sessionId,
        parentSessionId: null,
        isSubagent,
        cwd: meta.cwd,
        promptPreview: meta.prompt,
        input,
        output,
        cacheRead,
        cacheWrite,
        cacheWriteLong: 0,
        reasoning,
        reportedCostUsd: num(payload.cost_usd),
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
      provider: MUSE_PROVIDER,
      size: readRes.size,
      mtimeMs: readRes.mtimeMs,
      byteOffset: readRes.offset,
      metaJson: JSON.stringify(meta),
      lastScanAt: Date.now(),
    });
    scanned += 1;
  }

  return { provider: MUSE_PROVIDER, filesScanned: scanned, rowsUpserted: upserted, errors };
}

function parseMeta(raw?: string): { cwd: string; prompt: string; lastUserTs: number } {
  const empty = { cwd: "", prompt: "", lastUserTs: 0 };
  if (!raw) return empty;
  try {
    return { ...empty, ...(JSON.parse(raw) as Partial<typeof empty>) };
  } catch {
    return empty;
  }
}
