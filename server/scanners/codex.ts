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

export const CODEX_PROVIDER = "codex";
const BURST_WINDOW_MS = 2000;

export function codexRoots(env: NodeJS.ProcessEnv = process.env): string[] {
  const home = homedir();
  const base = env.CODEX_HOME?.trim() || join(home, ".codex");
  return base
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .flatMap((root) => [join(root, "sessions"), join(root, "archived_sessions")]);
}

interface CodexMeta {
  cwd: string;
  model: string;
  effort: string | null;
  session: string;
  prompt: string;
  totals: number[] | null;
  forked: boolean;
  forkPoint: number | null;
  baselineDone: boolean;
  firstTs: number | null;
  lastTurnStartMs: number;
  firstItemStartMs: number | null;
  lastItemLatencyMs: number | null;
  lastItemTokens: number;
}

export async function scanCodex(ctx: ScanRunContext): Promise<ProviderScanResult> {
  const { files, errors } = await walkFiles(codexRoots(ctx.env), (n) => n.endsWith(".jsonl"));
  let scanned = 0;
  let upserted = 0;

  for (const filePath of files) {
    if (ctx.shouldStop()) break;
    const cp = ctx.fullRescan ? null : ctx.store.getCheckpoint(filePath);
    const meta = parseMeta(cp?.metaJson);
    const rows: StoredCallRow[] = [];

    const readRes = await readNewLines(filePath, cp?.byteOffset ?? 0, (line) => {
      if (
        !line.includes('"session_meta"') &&
        !line.includes('"turn_context"') &&
        !line.includes('"token_count"') &&
        !line.includes('"task_started"') &&
        !line.includes('"item_completed"') &&
        !line.includes('"user_message"') &&
        !line.includes('"response_item"')
      ) {
        return;
      }

      let entry: Record<string, unknown>;
      try {
        entry = JSON.parse(line) as Record<string, unknown>;
      } catch {
        return;
      }
      const payload = (entry.payload && typeof entry.payload === "object"
        ? entry.payload
        : {}) as Record<string, unknown>;
      const entryTs = parseTs(entry.timestamp ?? entry.created_at);

      if (entry.type === "session_meta") {
        if (!meta.cwd && typeof payload.cwd === "string") meta.cwd = payload.cwd;
        const sid = payload.id ?? payload.session_id;
        if (!meta.session && typeof sid === "string") meta.session = sid;
        if (typeof payload.forked_from_id === "string" && payload.forked_from_id) {
          meta.forked = true;
          meta.forkPoint =
            typeof payload.forked_from_ordinal_exclusive === "number"
              ? payload.forked_from_ordinal_exclusive
              : null;
          meta.baselineDone = false;
          meta.firstTs = null;
        }
        return;
      }

      if (entry.type === "turn_context") {
        if (typeof payload.model === "string" && payload.model) meta.model = payload.model;
        if (typeof payload.effort === "string" && payload.effort) meta.effort = payload.effort;
        if (typeof payload.cwd === "string" && payload.cwd) meta.cwd = payload.cwd;
        return;
      }

      if (payload.type === "user_message") {
        const p = cleanPromptPreview(String(payload.message ?? ""));
        if (p) meta.prompt = p;
        if (Number.isFinite(entryTs)) {
          meta.lastTurnStartMs = entryTs;
          meta.firstItemStartMs = null;
        }
        return;
      }

      if (payload.type === "message" && payload.role === "user") {
        const p = cleanPromptPreview(extractUserText(payload.content));
        if (p) meta.prompt = p;
        if (Number.isFinite(entryTs)) {
          meta.lastTurnStartMs = entryTs;
          meta.firstItemStartMs = null;
        }
        return;
      }

      if (payload.type === "task_started") {
        const started = parseTs(payload.started_at) || entryTs;
        if (Number.isFinite(started)) {
          meta.lastTurnStartMs = started;
          meta.firstItemStartMs = null;
        }
        return;
      }

      // Codex newer rollouts emit item_completed with exact started_at_ms / completed_at_ms!
      if (payload.type === "item_completed") {
        const startMs = typeof payload.started_at_ms === "number" ? payload.started_at_ms : NaN;
        const endMs = typeof payload.completed_at_ms === "number" ? payload.completed_at_ms : NaN;
        if (Number.isFinite(startMs) && meta.firstItemStartMs == null) {
          meta.firstItemStartMs = startMs;
        }
        if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
          const itemDur = plausibleEstimatedLatencyMs(endMs - startMs);
          if (itemDur != null) {
            meta.lastItemLatencyMs = itemDur;
            meta.lastItemTokens = num(payload.content_token_count);
          }
        }
        return;
      }

      if (payload.type !== "token_count") return;
      const info = payload.info as Record<string, unknown> | undefined;
      const total = info?.total_token_usage as Record<string, unknown> | undefined;
      if (!info || !total) return;

      const current = [
        num(total.input_tokens),
        num(total.cached_input_tokens),
        num(total.cache_write_input_tokens),
        num(total.output_tokens),
        num(total.reasoning_output_tokens),
        num(total.total_tokens),
      ];
      const ordinal = num(entry.ordinal);

      if (meta.forked && !meta.baselineDone) {
        if (meta.forkPoint !== null) {
          if (!(ordinal > 0 && ordinal > meta.forkPoint)) {
            meta.totals = current;
            return;
          }
          const last = info.last_token_usage as Record<string, unknown> | undefined;
          if (last && Number.isFinite(entryTs)) {
            const lCached = num(last.cached_input_tokens);
            const lInput = num(last.input_tokens);
            const lOutput = num(last.output_tokens);
            const lWrite = num(last.cache_write_input_tokens);
            const lReasoning = num(last.reasoning_output_tokens);
            if (lInput + lCached + lOutput > 0) {
              pushRow(
                rows,
                meta,
                entryTs,
                Math.max(0, lInput - lCached),
                lOutput,
                lCached,
                lWrite,
                lReasoning,
                filePath,
              );
            }
          }
          meta.baselineDone = true;
          meta.totals = current;
          return;
        }
        if (meta.firstTs === null && Number.isFinite(entryTs)) meta.firstTs = entryTs;
        if (!Number.isFinite(entryTs) || meta.firstTs === null || entryTs - meta.firstTs <= BURST_WINDOW_MS) {
          meta.totals = current;
          return;
        }
        meta.baselineDone = true;
      }

      if (meta.forked && meta.baselineDone && meta.forkPoint !== null && ordinal > 0 && ordinal <= meta.forkPoint) {
        meta.totals = current;
        return;
      }

      const prev = meta.totals;
      meta.totals = current;
      const reset = prev != null && (current[5] ?? 0) < (prev[5] ?? 0);
      const delta =
        prev && !reset ? current.map((v, i) => Math.max(0, v - (prev[i] ?? 0))) : current.slice();
      const [dInput, dCached, dCacheWrite, dOutput, dReasoning, dTotal] = delta;
      if ((dTotal ?? 0) <= 0 || !Number.isFinite(entryTs)) return;

      const freshInput = Math.max(0, (dInput ?? 0) - (dCached ?? 0));
      pushRow(
        rows,
        meta,
        entryTs,
        freshInput,
        dOutput ?? 0,
        dCached ?? 0,
        dCacheWrite ?? 0,
        dReasoning ?? 0,
        filePath,
      );
      meta.lastTurnStartMs = entryTs;
      meta.firstItemStartMs = null;
      meta.lastItemLatencyMs = null;
      meta.lastItemTokens = 0;
    });

    if (!readRes) continue;
    if ("error" in readRes) {
      errors.push({ source: filePath, message: readRes.error });
      continue;
    }

    if (rows.length > 0) upserted += ctx.store.upsertCalls(rows);
    ctx.store.setCheckpoint({
      filePath,
      provider: CODEX_PROVIDER,
      size: readRes.size,
      mtimeMs: readRes.mtimeMs,
      byteOffset: readRes.offset,
      metaJson: JSON.stringify(meta),
      lastScanAt: Date.now(),
    });
    scanned += 1;
  }

  return { provider: CODEX_PROVIDER, filesScanned: scanned, rowsUpserted: upserted, errors };
}

function pushRow(
  rows: StoredCallRow[],
  meta: CodexMeta,
  ts: number,
  input: number,
  output: number,
  cacheRead: number,
  cacheWrite: number,
  reasoning: number,
  filePath: string,
): void {
  const model = meta.model || "codex";
  const callKey = `codex:${ts}|${model}|${input}|${cacheRead}|${cacheWrite}|${output}|${reasoning}`;
  const estTtftMs =
    meta.firstItemStartMs != null && meta.lastTurnStartMs > 0 && meta.firstItemStartMs >= meta.lastTurnStartMs
      ? plausibleEstimatedLatencyMs(meta.firstItemStartMs - meta.lastTurnStartMs)
      : null;
  const durMs =
    meta.lastItemLatencyMs ??
    (meta.lastTurnStartMs > 0 ? plausibleEstimatedLatencyMs(ts - meta.lastTurnStartMs) : null);
  const tps = computeTps(meta.lastItemTokens > 0 ? meta.lastItemTokens : output, durMs);

  rows.push({
    callKey,
    ts,
    provider: CODEX_PROVIDER,
    model,
    thinkingLevel: meta.effort,
    sessionId: meta.session || basename(filePath).replace(/\.jsonl$/i, "") || "codex",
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
    reportedCostUsd: 0,
    ttftMs: estTtftMs,
    ttfatMs: null,
    durationMs: durMs,
    toolDurationMs: null,
    toolCount: 0,
    tps,
    speedFidelity: estTtftMs != null || durMs != null ? "estimated" : "none",
    compacted: false,
    sourceFile: filePath,
  });
}

function parseMeta(raw?: string): CodexMeta {
  const empty: CodexMeta = {
    cwd: "",
    model: "",
    effort: null,
    session: "",
    prompt: "",
    totals: null,
    forked: false,
    forkPoint: null,
    baselineDone: false,
    firstTs: null,
    lastTurnStartMs: 0,
    firstItemStartMs: null,
    lastItemLatencyMs: null,
    lastItemTokens: 0,
  };
  if (!raw) return empty;
  try {
    return { ...empty, ...(JSON.parse(raw) as Partial<CodexMeta>) };
  } catch {
    return empty;
  }
}
