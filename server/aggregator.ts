import { basename } from "node:path";
import {
  PROVIDER_LABELS,
  type AgentSessionNode,
  type AgentTelemetry,
  type AnomalyDay,
  type CacheBustEvent,
  type ContextTtftPoint,
  type CostSource,
  type DashboardQuery,
  type DashboardReport,
  type DatePreset,
  type Granularity,
  type HistogramBin,
  type LiveActiveTurn,
  type MatrixCellSchema,
  type ModelRow,
  type ProjectRow,
  type ProviderSummaryRow,
  type QuotaSnapshot,
  type ScanSourceStatus,
  type SidebarSummary,
  type SlowTurnRow,
  type SpeedFidelity,
  type SpeedModelRow,
  type SpeedSampleFilter,
  type SpeedSummary,
  type StudioSettings,
  type TaskWorkspaceRow,
  type TimeSeriesBucket,
  type TokenBreakdown,
  type TurnWaterfallRow,
  type WorkspaceBadgeMap,
  type WorkspaceTelemetry,
} from "../shared/contracts";
import { formatDateIso, formatDateShort, formatTokens, formatUsd } from "../shared/format";
import { estimateCost, resolveModelRate, type ModelRate } from "../shared/pricing";
import type { HistoricalTurnTiming, PaseoAgentMeta, PaseoTopologySnapshot, PaseoWorkspaceMeta } from "./paseo-bridge";
import type { StoredCallRow, StoredLiveTurn } from "./sqlite";
import type { z } from "zod";

type MatrixCell = z.infer<typeof MatrixCellSchema>;

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

export interface EnrichedCall {
  id: string;
  ts: number;
  provider: string;
  model: string;
  thinkingLevel: string | null;
  sessionId: string;
  paseoAgentId: string | null;
  parentAgentId: string | null;
  isSubagent: boolean;
  workspaceId: string | null;
  workspaceTitle: string;
  workspaceBranch: string | null;
  workspaceStatus: string;
  isExternalCli: boolean;
  projectName: string;
  projectPath: string;
  promptPreview: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cacheWriteLong: number;
  reasoning: number;
  workTokens: number;
  cachedTokens: number;
  totalTokens: number;
  contextTokens: number;
  contextLimit: number | null;
  reportedCostUsd: number;
  estimatedCostUsd: number;
  costUsd: number;
  cacheSavingsUsd: number;
  unpricedTokens: number;
  costSource: Exclude<CostSource, "mixed">;
  cacheHitRate: number;
  ttftMs: number | null;
  ttfatMs: number | null;
  durationMs: number | null;
  toolDurationMs: number | null;
  toolCount: number;
  tps: number | null;
  speedFidelity: SpeedFidelity;
  compacted: boolean;
}

export function resolveDateWindow(
  range: DatePreset,
  nowMs: number,
  fromMs?: number,
  toMs?: number,
): { fromMs: number; toMs: number } {
  const end = nowMs;
  if (range === "custom" && typeof fromMs === "number" && typeof toMs === "number" && toMs > fromMs) {
    return { fromMs, toMs };
  }
  if (range === "1h") return { fromMs: end - HOUR_MS, toMs: end };
  if (range === "24h") return { fromMs: end - 24 * HOUR_MS, toMs: end };
  if (range === "today") {
    const d = new Date(end);
    d.setHours(0, 0, 0, 0);
    return { fromMs: d.getTime(), toMs: end };
  }
  if (range === "7d") return { fromMs: end - 7 * DAY_MS, toMs: end };
  if (range === "30d") return { fromMs: end - 30 * DAY_MS, toMs: end };
  if (range === "month") {
    const d = new Date(end);
    d.setDate(1);
    d.setHours(0, 0, 0, 0);
    return { fromMs: d.getTime(), toMs: end };
  }
  if (range === "12w") return { fromMs: end - 84 * DAY_MS, toMs: end };
  if (range === "12m") return { fromMs: end - 365 * DAY_MS, toMs: end };
  return { fromMs: end - 365 * 3 * DAY_MS, toMs: end };
}

export function resolveGranularity(
  requested: Granularity,
  spanMs: number,
): "minute" | "hour" | "day" | "week" | "month" {
  let g: "minute" | "hour" | "day" | "week" | "month";
  if (requested === "auto") {
    if (spanMs <= 2 * HOUR_MS) g = "minute";
    else if (spanMs <= 48 * HOUR_MS) g = "hour";
    else if (spanMs <= 45 * DAY_MS) g = "day";
    else if (spanMs <= 160 * DAY_MS) g = "week";
    else g = "month";
  } else {
    g = requested;
  }
  // Keep bucket count <= 180 so the time axis stays linear, contiguous, and tappable
  if (g === "minute" && spanMs > 180 * 60_000) g = "hour";
  if (g === "hour" && spanMs > 180 * HOUR_MS) g = "day";
  if (g === "day" && spanMs > 180 * DAY_MS) g = "week";
  if (g === "week" && spanMs > 180 * 7 * DAY_MS) g = "month";
  return g;
}

function normalizeProviderForMatch(provider: string): string {
  if (provider === "antigravity") return "agy";
  return provider;
}

export function enrichCalls(
  rawCalls: readonly StoredCallRow[],
  liveTurns: readonly StoredLiveTurn[],
  topology: PaseoTopologySnapshot,
  settings: StudioSettings,
  externalRates: Readonly<Record<string, ModelRate>>,
): EnrichedCall[] {
  // Index live turns by sessionId and by agentId+timestamp for fast exact-TTFT enrichment
  const liveBySession = new Map<string, StoredLiveTurn[]>();
  const matchedLiveKeys = new Set<string>();
  for (const lt of liveTurns) {
    if (lt.sessionId) {
      const list = liveBySession.get(lt.sessionId) ?? [];
      list.push(lt);
      liveBySession.set(lt.sessionId, list);
    }
  }

  const enriched: EnrichedCall[] = [];

  const buildCall = (
    c: StoredCallRow,
    agentMeta: PaseoAgentMeta | null,
    wsMeta: PaseoWorkspaceMeta | null,
    matchedLive: StoredLiveTurn | null,
    matchedHist: HistoricalTurnTiming | null,
  ): EnrichedCall => {
    const model =
      c.model && c.model !== "unknown"
        ? c.model
        : matchedLive?.model && matchedLive.model !== "unknown"
          ? matchedLive.model
          : agentMeta?.model || "unknown";

    const priced = estimateCost(
      model,
      {
        input: c.input,
        output: c.output,
        cacheRead: c.cacheRead,
        cacheWrite: c.cacheWrite,
        cacheWriteLong: c.cacheWriteLong,
        reportedCost: c.reportedCostUsd || matchedLive?.reportedCostUsd || 0,
      },
      settings.customPrices,
      externalRates,
    );

    const workTokens = c.input + c.output;
    const cachedTokens = c.cacheRead + c.cacheWrite;
    const totalTokens = workTokens + cachedTokens;
    const inputSide = c.input + c.cacheRead + c.cacheWrite;
    const cacheHitRate = inputSide > 0 ? c.cacheRead / inputSide : 0;

    // Speed priority: Tier 1 exact live telemetry > Tier 2 Paseo DB turn timing > CLI log estimate
    let ttftMs = c.ttftMs;
    let ttfatMs = c.ttfatMs;
    let durationMs = c.durationMs;
    let toolDurationMs = c.toolDurationMs;
    let toolCount = c.toolCount;
    let tps = c.tps;
    let speedFidelity: SpeedFidelity = c.speedFidelity;
    let compacted = c.compacted;

    if (matchedLive && matchedLive.ttftMs != null) {
      ttftMs = matchedLive.ttftMs;
      ttfatMs = matchedLive.ttfatMs;
      durationMs = matchedLive.durationMs ?? durationMs;
      toolDurationMs = matchedLive.toolDurationMs;
      toolCount = Math.max(toolCount, matchedLive.toolCount);
      if (matchedLive.tps != null) tps = matchedLive.tps;
      else if (durationMs != null && c.output > 0) {
        const netMs = Math.max(120, durationMs - (toolDurationMs ?? 0) - ttftMs);
        tps = Math.round((c.output / (netMs / 1000)) * 10) / 10;
      }
      speedFidelity = "exact";
      compacted = compacted || matchedLive.compacted;
    } else if (matchedHist && matchedHist.ttftMs != null && speedFidelity !== "exact") {
      ttftMs = matchedHist.ttftMs;
      ttfatMs = matchedHist.ttfatMs;
      durationMs = matchedHist.durationMs ?? durationMs;
      toolCount = Math.max(toolCount, matchedHist.toolCount);
      speedFidelity = "estimated";
      compacted = compacted || matchedHist.compacted;
    }

    const cwd = c.cwd || agentMeta?.cwd || wsMeta?.directory || "";
    const projectPath = wsMeta?.directory || cwd || "";
    const projectName = wsMeta?.projectName || (cwd ? basename(cwd) : "Other");
    const isExternalCli = !agentMeta && !wsMeta;

    return {
      id: c.callKey,
      ts: c.ts,
      provider: c.provider,
      model,
      thinkingLevel:
        c.thinkingLevel ?? matchedLive?.thinkingLevel ?? agentMeta?.thinkingOptionId ?? null,
      sessionId: c.sessionId || agentMeta?.id || c.callKey,
      paseoAgentId: agentMeta?.id ?? matchedLive?.agentId ?? null,
      parentAgentId: agentMeta?.parentAgentId ?? matchedLive?.parentAgentId ?? null,
      isSubagent: c.isSubagent || Boolean(agentMeta?.parentAgentId || matchedLive?.parentAgentId),
      workspaceId: wsMeta?.id ?? agentMeta?.workspaceId ?? matchedLive?.workspaceId ?? null,
      workspaceTitle:
        wsMeta?.title ||
        agentMeta?.title ||
        c.promptPreview ||
        (cwd ? basename(cwd) : c.sessionId.slice(0, 10)),
      workspaceBranch: wsMeta?.branch ?? null,
      workspaceStatus: wsMeta?.status ?? (isExternalCli ? "external" : "idle"),
      isExternalCli,
      projectName,
      projectPath,
      promptPreview: c.promptPreview || matchedLive?.promptPreview || matchedHist?.promptPreview || "",
      input: c.input,
      output: c.output,
      cacheRead: c.cacheRead,
      cacheWrite: c.cacheWrite,
      cacheWriteLong: c.cacheWriteLong,
      reasoning: c.reasoning,
      workTokens,
      cachedTokens,
      totalTokens,
      contextTokens: Math.max(matchedLive?.contextTokens ?? 0, c.input + c.cacheRead + c.cacheWrite),
      contextLimit: priced.contextLimit,
      reportedCostUsd: priced.reportedCostUsd,
      estimatedCostUsd: priced.estimatedCostUsd,
      costUsd: priced.costUsd,
      cacheSavingsUsd: priced.cacheSavingsUsd,
      unpricedTokens: priced.unpricedTokens,
      costSource: priced.source,
      cacheHitRate,
      ttftMs,
      ttfatMs,
      durationMs,
      toolDurationMs,
      toolCount,
      tps,
      speedFidelity,
      compacted,
    };
  };

  // Greedy 1-to-1 best-distance assignment between rawCalls and liveTurns (same sessionId, <= 180s)
  // Prevents a single multi-tool liveTurn from overwriting and double-counting N separate API calls.
  const matchedLiveByCallIdx = new Map<number, StoredLiveTurn>();
  const candidates: Array<{ callIdx: number; lt: StoredLiveTurn; dist: number }> = [];
  for (let i = 0; i < rawCalls.length; i += 1) {
    const c = rawCalls[i]!;
    if (!c.sessionId) continue;
    const list = liveBySession.get(c.sessionId);
    if (!list) continue;
    for (const lt of list) {
      const anchor = lt.endedAt ?? lt.startedAt;
      const dist = Math.abs(c.ts - anchor);
      if (dist < 180_000) {
        candidates.push({ callIdx: i, lt, dist });
      }
    }
  }
  candidates.sort((a, b) => a.dist - b.dist);
  for (const cand of candidates) {
    if (matchedLiveByCallIdx.has(cand.callIdx) || matchedLiveKeys.has(cand.lt.turnKey)) continue;
    matchedLiveByCallIdx.set(cand.callIdx, cand.lt);
    matchedLiveKeys.add(cand.lt.turnKey);
  }

  for (let i = 0; i < rawCalls.length; i += 1) {
    const c = rawCalls[i]!;
    let agentMeta: PaseoAgentMeta | null = null;
    if (c.sessionId) {
      agentMeta = topology.agentsBySessionId.get(c.sessionId) ?? null;
      if (!agentMeta && c.parentSessionId) {
        agentMeta = topology.agentsBySessionId.get(c.parentSessionId) ?? null;
      }
    }
    let wsMeta: PaseoWorkspaceMeta | null = null;
    if (agentMeta?.workspaceId) {
      wsMeta = topology.workspacesById.get(agentMeta.workspaceId) ?? null;
    }
    if (!wsMeta && c.cwd) {
      wsMeta = topology.workspacesByDir.get(c.cwd) ?? null;
    }

    const matchedLive = matchedLiveByCallIdx.get(i) ?? null;

    // Match historical Paseo DB turn timing for this Paseo agent (if not already exact)
    let matchedHist: HistoricalTurnTiming | null = null;
    if (!matchedLive && agentMeta) {
      const hList = topology.historicalTimingsByAgent.get(agentMeta.id);
      if (hList && hList.length > 0) {
        let bestDist = 120_000;
        for (const h of hList) {
          const dist = Math.abs(c.ts - h.userTs);
          if (dist < bestDist) {
            bestDist = dist;
            matchedHist = h;
          }
        }
      }
    }

    enriched.push(buildCall(c, agentMeta, wsMeta, matchedLive, matchedHist));
  }

  // Include live turns that had no corresponding local CLI log row yet (e.g., ACP or delayed flush)
  for (const lt of liveTurns) {
    if (matchedLiveKeys.has(lt.turnKey)) continue;
    if (lt.input + lt.output + lt.cacheRead + lt.cacheWrite === 0 && lt.ttftMs == null) continue;
    const agentMeta = topology.agentsById.get(lt.agentId) ?? null;
    const wsMeta = lt.workspaceId ? topology.workspacesById.get(lt.workspaceId) ?? null : null;
    const synthetic: StoredCallRow = {
      callKey: `live:${lt.turnKey}`,
      ts: lt.endedAt ?? lt.startedAt,
      provider: normalizeProviderForMatch(lt.provider),
      model: lt.model,
      thinkingLevel: lt.thinkingLevel,
      sessionId: lt.sessionId || lt.agentId,
      parentSessionId: lt.parentAgentId,
      isSubagent: Boolean(lt.parentAgentId),
      cwd: lt.cwd,
      promptPreview: lt.promptPreview,
      input: lt.input,
      output: lt.output,
      cacheRead: lt.cacheRead,
      cacheWrite: lt.cacheWrite,
      cacheWriteLong: 0,
      reasoning: lt.reasoning,
      reportedCostUsd: lt.reportedCostUsd,
      ttftMs: lt.ttftMs,
      ttfatMs: lt.ttfatMs,
      durationMs: lt.durationMs,
      toolDurationMs: lt.toolDurationMs,
      toolCount: lt.toolCount,
      tps: lt.tps,
      speedFidelity: lt.ttftMs != null ? "exact" : "none",
      compacted: lt.compacted,
      sourceFile: null,
    };
    enriched.push(buildCall(synthetic, agentMeta, wsMeta, lt, null));
  }

  enriched.sort((a, b) => a.ts - b.ts);
  return enriched;
}

export function summarizeTokens(calls: readonly EnrichedCall[]): TokenBreakdown {
  let requests = 0;
  let input = 0;
  let output = 0;
  let cacheRead = 0;
  let cacheWrite = 0;
  let cacheWriteLong = 0;
  let reasoning = 0;
  let reportedCostUsd = 0;
  let estimatedCostUsd = 0;
  let costUsd = 0;
  let cacheSavingsUsd = 0;
  let unpricedTokens = 0;
  const unpricedModels = new Set<string>();

  for (const c of calls) {
    requests += 1;
    input += c.input;
    output += c.output;
    cacheRead += c.cacheRead;
    cacheWrite += c.cacheWrite;
    cacheWriteLong += c.cacheWriteLong;
    reasoning += c.reasoning;
    reportedCostUsd += c.reportedCostUsd;
    estimatedCostUsd += c.estimatedCostUsd;
    costUsd += c.costUsd;
    cacheSavingsUsd += c.cacheSavingsUsd;
    unpricedTokens += c.unpricedTokens;
    if (c.unpricedTokens > 0) unpricedModels.add(c.model);
  }

  const workTokens = input + output;
  const cachedTokens = cacheRead + cacheWrite;
  const totalTokens = workTokens + cachedTokens;
  const inputSide = input + cacheRead + cacheWrite;
  const cacheHitRate = inputSide > 0 ? cacheRead / inputSide : 0;
  const cacheReuseRatio = cacheWrite > 0 ? cacheRead / cacheWrite : cacheRead > 0 ? 1 : 0;

  let costSource: CostSource = "estimated";
  if (reportedCostUsd > 0 && estimatedCostUsd > 0) costSource = "mixed";
  else if (reportedCostUsd > 0) costSource = "reported";
  else if (unpricedTokens > 0 && estimatedCostUsd <= 0) costSource = "unpriced";

  return {
    requests,
    input: Math.round(input),
    output: Math.round(output),
    cacheRead: Math.round(cacheRead),
    cacheWrite: Math.round(cacheWrite),
    cacheWriteLong: Math.round(cacheWriteLong),
    reasoning: Math.round(reasoning),
    workTokens: Math.round(workTokens),
    cachedTokens: Math.round(cachedTokens),
    totalTokens: Math.round(totalTokens),
    reportedCostUsd: round4(reportedCostUsd),
    estimatedCostUsd: round4(estimatedCostUsd),
    costUsd: round4(costUsd),
    cacheSavingsUsd: round4(cacheSavingsUsd),
    unpricedTokens: Math.round(unpricedTokens),
    unpricedModels: [...unpricedModels].sort(),
    costSource,
    cacheHitRate: round4(cacheHitRate),
    cacheReuseRatio: Math.round(cacheReuseRatio * 100) / 100,
  };
}

function percentile(sorted: readonly number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return Math.round(sorted[idx]! * 10) / 10;
}

export function summarizeSpeed(
  calls: readonly EnrichedCall[],
  filter: SpeedSampleFilter = "all",
): SpeedSummary {
  const ttfts: number[] = [];
  const ttfats: number[] = [];
  const tpss: number[] = [];
  const durs: number[] = [];
  const turnToolParts: number[] = [];
  const turnThinkParts: number[] = [];
  const turnAnswerParts: number[] = [];
  let exactCount = 0;
  let estCount = 0;

  for (const c of calls) {
    if (c.speedFidelity === "exact") exactCount += 1;
    else if (c.speedFidelity === "estimated") estCount += 1;
    if (filter === "exact" && c.speedFidelity !== "exact") continue;
    if (c.ttftMs != null) ttfts.push(c.ttftMs);
    if (c.ttfatMs != null) ttfats.push(c.ttfatMs);
    if (c.tps != null) tpss.push(c.tps);
    if (c.durationMs != null && c.durationMs > 0) {
      durs.push(c.durationMs);
      const ttftPart = c.ttftMs != null ? Math.min(c.ttftMs, c.durationMs) : 0;
      const thinkPart =
        c.ttftMs != null && c.ttfatMs != null && c.ttfatMs > c.ttftMs
          ? Math.min(c.ttfatMs - c.ttftMs, Math.max(0, c.durationMs - ttftPart))
          : 0;
      const toolPart =
        c.toolDurationMs != null && c.toolDurationMs > 0
          ? Math.min(c.toolDurationMs, Math.max(0, c.durationMs - ttftPart - thinkPart))
          : 0;
      const answerPart = Math.max(0, c.durationMs - ttftPart - thinkPart - toolPart);
      turnThinkParts.push(thinkPart);
      turnToolParts.push(toolPart);
      turnAnswerParts.push(answerPart);
    }
  }

  ttfts.sort((a, b) => a - b);
  ttfats.sort((a, b) => a - b);
  tpss.sort((a, b) => a - b);

  const avg = (arr: number[]) =>
    arr.length > 0 ? Math.round((arr.reduce((s, v) => s + v, 0) / arr.length) * 10) / 10 : null;

  const avgTurn = avg(durs);
  const rawAvgTool = avg(turnToolParts);
  const rawAvgThink = avg(turnThinkParts);
  const rawAvgAnswer = avg(turnAnswerParts);
  const p50Ttft = percentile(ttfts, 0.5);
  const p50Ttfat = percentile(ttfats, 0.5);

  return {
    sampleCount: ttfts.length,
    exactSampleCount: exactCount,
    estimatedSampleCount: estCount,
    p50TtftMs: p50Ttft,
    p90TtftMs: percentile(ttfts, 0.9),
    p99TtftMs: percentile(ttfts, 0.99),
    minTtftMs: ttfts.length > 0 ? ttfts[0]! : null,
    maxTtftMs: ttfts.length > 0 ? ttfts[ttfts.length - 1]! : null,
    p50TtfatMs: p50Ttfat,
    p90TtfatMs: percentile(ttfats, 0.9),
    avgTps: avg(tpss),
    p50Tps: percentile(tpss, 0.5),
    p90Tps: percentile(tpss, 0.9),
    avgTurnDurationMs: avgTurn,
    avgToolDurationMs: rawAvgTool != null && rawAvgTool > 0 ? Math.round(rawAvgTool) : null,
    avgThinkingDurationMs: rawAvgThink != null && rawAvgThink > 0 ? Math.round(rawAvgThink) : null,
    avgAnswerDurationMs: rawAvgAnswer != null && rawAvgAnswer > 0 ? Math.round(rawAvgAnswer) : null,
  };
}

export function detectCacheBusts(
  calls: readonly EnrichedCall[],
  topology: PaseoTopologySnapshot,
  settings?: StudioSettings,
  externalRates?: Readonly<Record<string, ModelRate>>,
): {
  events: CacheBustEvent[];
  totalCount: number;
  reasonCounts: Record<CacheBustEvent["reason"], number>;
  bustedIds: Set<string>;
  extraCostUsd: number;
} {
  const bySession = new Map<string, EnrichedCall[]>();
  for (const c of calls) {
    const list = bySession.get(c.sessionId) ?? [];
    list.push(c);
    bySession.set(c.sessionId, list);
  }

  const events: CacheBustEvent[] = [];
  const bustedIds = new Set<string>();
  const reasonCounts: Record<CacheBustEvent["reason"], number> = {
    ttl_expired: 0,
    model_switch: 0,
    compaction: 0,
    prefix_changed: 0,
  };
  let extraCostUsd = 0;

  for (const [sid, list] of bySession.entries()) {
    if (list.length < 2) continue;
    list.sort((a, b) => a.ts - b.ts);
    for (let i = 1; i < list.length; i += 1) {
      const prev = list[i - 1]!;
      const curr = list[i]!;
      const prevHit = prev.cacheHitRate;
      const currHit = curr.cacheHitRate;
      // Significant drop from warm cache into cold rewrite
      if (prevHit >= 0.7 && currHit < 0.3 && curr.cacheWrite + curr.input >= 2000) {
        // Subtract current turn duration when available so long turns are not misread as idle gaps
        const rawGapMs = curr.ts - prev.ts;
        const adjustedGapMs =
          curr.durationMs != null && curr.durationMs > 0 && curr.durationMs < rawGapMs
            ? rawGapMs - curr.durationMs
            : rawGapMs;
        const gapSec = Math.max(0, Math.round(adjustedGapMs / 1000));
        let reason: CacheBustEvent["reason"] = "prefix_changed";
        const compTs = curr.paseoAgentId
          ? topology.compactionTimestampsByAgent.get(curr.paseoAgentId) ?? []
          : [];
        const swTs = curr.paseoAgentId
          ? topology.switchTimestampsByAgent.get(curr.paseoAgentId) ?? []
          : [];

        if (curr.compacted || compTs.some((t) => t >= prev.ts && t <= curr.ts + 5000)) {
          reason = "compaction";
        } else if (
          curr.model !== prev.model ||
          curr.provider !== prev.provider ||
          swTs.some((t) => t >= prev.ts && t <= curr.ts + 5000)
        ) {
          reason = "model_switch";
        } else if (gapSec >= 300) {
          reason = "ttl_expired";
        }

        // Compute true extra cost of cold write/input vs warm cache read using model rate table
        const rate = resolveModelRate(curr.model, settings?.customPrices, externalRates);
        let wasted = 0;
        if (rate) {
          const cwLong = Math.min(curr.cacheWriteLong, curr.cacheWrite);
          const cwShort = Math.max(0, curr.cacheWrite - cwLong);
          const longRate = rate.cacheWriteLong ?? rate.cacheWrite;
          const actualInSide =
            (curr.input * rate.input + cwShort * rate.cacheWrite + cwLong * longRate) / 1_000_000;
          const warmInSide = ((curr.input + curr.cacheWrite) * rate.cacheRead) / 1_000_000;
          wasted = round4(Math.max(0, actualInSide - warmInSide));
        } else if (curr.costUsd > 0) {
          wasted = round4(curr.costUsd * 0.5);
        }

        extraCostUsd += wasted;
        reasonCounts[reason] += 1;
        bustedIds.add(curr.id);
        events.push({
          id: `${sid}:${curr.id}`,
          ts: curr.ts,
          sessionId: sid,
          taskTitle: curr.workspaceTitle,
          workspaceId: curr.workspaceId,
          agentId: curr.paseoAgentId,
          model: curr.model,
          provider: curr.provider,
          prevHitRate: round4(prevHit),
          currHitRate: round4(currHit),
          cacheWriteTokens: curr.cacheWrite || curr.input,
          wastedCostUsd: wasted,
          idleGapSec: gapSec,
          reason,
        });
      }
    }
  }

  const totalCount = events.length;
  events.sort((a, b) => b.wastedCostUsd - a.wastedCostUsd || b.ts - a.ts);
  return {
    events: events.slice(0, 60),
    totalCount,
    reasonCounts,
    bustedIds,
    extraCostUsd: round4(extraCostUsd),
  };
}

function buildTimeBuckets(
  calls: readonly EnrichedCall[],
  fromMs: number,
  toMs: number,
  granularity: "minute" | "hour" | "day" | "week" | "month",
  speedFilter: SpeedSampleFilter,
): TimeSeriesBucket[] {
  const buckets = new Map<
    string,
    {
      key: string;
      label: string;
      fullLabel: string;
      startMs: number;
      endMs: number;
      calls: EnrichedCall[];
    }
  >();

  const stepBucket = (ts: number) => {
    const d = new Date(ts);
    if (granularity === "minute") {
      d.setSeconds(0, 0);
      const start = d.getTime();
      const hh = String(d.getHours()).padStart(2, "0");
      const mm = String(d.getMinutes()).padStart(2, "0");
      return {
        key: `${start}`,
        label: `${hh}:${mm}`,
        fullLabel: `${formatDateShort(start)} ${hh}:${mm}`,
        startMs: start,
        endMs: start + 60_000,
      };
    }
    if (granularity === "hour") {
      d.setMinutes(0, 0, 0);
      const start = d.getTime();
      const hh = String(d.getHours()).padStart(2, "0");
      return {
        key: `${start}`,
        label: `${hh}:00`,
        fullLabel: `${formatDateShort(start)} ${hh}:00`,
        startMs: start,
        endMs: start + HOUR_MS,
      };
    }
    if (granularity === "day") {
      d.setHours(0, 0, 0, 0);
      const start = d.getTime();
      return {
        key: formatDateIso(start),
        label: formatDateShort(start),
        fullLabel: formatDateIso(start),
        startMs: start,
        endMs: start + DAY_MS,
      };
    }
    if (granularity === "week") {
      const day = (d.getDay() + 6) % 7; // Monday start
      d.setDate(d.getDate() - day);
      d.setHours(0, 0, 0, 0);
      const start = d.getTime();
      return {
        key: formatDateIso(start),
        label: formatDateShort(start),
        fullLabel: `W ${formatDateIso(start)}`,
        startMs: start,
        endMs: start + 7 * DAY_MS,
      };
    }
    d.setDate(1);
    d.setHours(0, 0, 0, 0);
    const start = d.getTime();
    const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    const nextMonth = new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
    return { key: ym, label: ym, fullLabel: ym, startMs: start, endMs: nextMonth };
  };

  // Pre-seed empty buckets across the range (bounded to max 180 buckets for crisp UI)
  let cursor = stepBucket(fromMs).startMs;
  let guard = 0;
  while (cursor <= toMs && guard < 180) {
    const info = stepBucket(cursor);
    if (!buckets.has(info.key)) {
      buckets.set(info.key, { ...info, calls: [] });
    }
    cursor = info.endMs;
    guard += 1;
  }

  for (const c of calls) {
    const info = stepBucket(c.ts);
    let slot = buckets.get(info.key);
    if (!slot) {
      slot = { ...info, calls: [] };
      buckets.set(info.key, slot);
    }
    slot.calls.push(c);
  }

  return [...buckets.values()]
    .sort((a, b) => a.startMs - b.startMs)
    .map((slot) => {
      const sum = summarizeTokens(slot.calls);
      const spd = summarizeSpeed(slot.calls, speedFilter);
      const byModel: Record<string, number> = {};
      const byModelWork: Record<string, number> = {};
      const byModelCached: Record<string, number> = {};
      const byModelCost: Record<string, number> = {};
      const byModelReqs: Record<string, number> = {};
      const byProvider: Record<string, number> = {};
      const byProviderWork: Record<string, number> = {};
      const byProviderCached: Record<string, number> = {};
      const byProviderCost: Record<string, number> = {};
      const byProviderReqs: Record<string, number> = {};

      for (const c of slot.calls) {
        byModel[c.model] = (byModel[c.model] ?? 0) + c.totalTokens;
        byModelWork[c.model] = (byModelWork[c.model] ?? 0) + c.workTokens;
        byModelCached[c.model] = (byModelCached[c.model] ?? 0) + c.cachedTokens;
        byModelCost[c.model] = round4((byModelCost[c.model] ?? 0) + c.costUsd);
        byModelReqs[c.model] = (byModelReqs[c.model] ?? 0) + 1;
        byProvider[c.provider] = (byProvider[c.provider] ?? 0) + c.totalTokens;
        byProviderWork[c.provider] = (byProviderWork[c.provider] ?? 0) + c.workTokens;
        byProviderCached[c.provider] = (byProviderCached[c.provider] ?? 0) + c.cachedTokens;
        byProviderCost[c.provider] = round4((byProviderCost[c.provider] ?? 0) + c.costUsd);
        byProviderReqs[c.provider] = (byProviderReqs[c.provider] ?? 0) + 1;
      }

      return {
        key: slot.key,
        label: slot.label,
        fullLabel: slot.fullLabel,
        startMs: slot.startMs,
        endMs: slot.endMs,
        requests: sum.requests,
        input: sum.input,
        output: sum.output,
        cacheRead: sum.cacheRead,
        cacheWrite: sum.cacheWrite,
        reasoning: sum.reasoning,
        workTokens: sum.workTokens,
        cachedTokens: sum.cachedTokens,
        totalTokens: sum.totalTokens,
        costUsd: sum.costUsd,
        cacheSavingsUsd: sum.cacheSavingsUsd,
        cacheHitRate: sum.cacheHitRate,
        p50TtftMs: spd.p50TtftMs,
        avgTps: spd.avgTps,
        byModel,
        byModelWork,
        byModelCached,
        byModelCost,
        byModelReqs,
        byProvider,
        byProviderWork,
        byProviderCached,
        byProviderCost,
        byProviderReqs,
      };
    });
}

function buildHistogram(values: number[], edges: readonly number[], fmt: (n: number) => string): HistogramBin[] {
  const bins: HistogramBin[] = [];
  for (let i = 0; i < edges.length; i += 1) {
    const from = edges[i]!;
    const to = i + 1 < edges.length ? edges[i + 1]! : null;
    const label = to == null ? `${fmt(from)}+` : `${fmt(from)}–${fmt(to)}`;
    let count = 0;
    for (const v of values) {
      if (v >= from && (to == null || v < to)) count += 1;
    }
    bins.push({ label, from, to, count });
  }
  return bins;
}

function toWaterfallRow(c: EnrichedCall, bustedIds: Set<string>): TurnWaterfallRow {
  return {
    id: c.id,
    ts: c.ts,
    model: c.model,
    provider: c.provider,
    promptPreview: c.promptPreview,
    input: c.input,
    output: c.output,
    cacheRead: c.cacheRead,
    cacheWrite: c.cacheWrite,
    reasoning: c.reasoning,
    contextTokens: c.contextTokens,
    contextLimit: c.contextLimit,
    costUsd: c.costUsd,
    cacheHitRate: c.cacheHitRate,
    ttftMs: c.ttftMs,
    ttfatMs: c.ttfatMs,
    tps: c.tps,
    durationMs: c.durationMs,
    toolDurationMs: c.toolDurationMs,
    toolCount: c.toolCount,
    speedFidelity: c.speedFidelity,
    cacheBusted: bustedIds.has(c.id),
    compacted: c.compacted,
  };
}

export function buildDashboardReport(params: {
  query: DashboardQuery;
  allCalls: readonly EnrichedCall[];
  topology: PaseoTopologySnapshot;
  settings: StudioSettings;
  externalRates?: Readonly<Record<string, ModelRate>>;
  rateTableStatus: DashboardReport["rateTableStatus"];
  scanning: boolean;
  scanProgress: { done: number; total: number };
  liveActiveTurns: LiveActiveTurn[];
  quotas: QuotaSnapshot;
  sources: ScanSourceStatus[];
  nowMs?: number;
}): DashboardReport {
  const now = params.nowMs ?? Date.now();
  const { fromMs, toMs } = resolveDateWindow(
    params.query.range,
    now,
    params.query.fromMs,
    params.query.toMs,
  );
  const spanMs = Math.max(60_000, toMs - fromMs);
  const resolvedGranularity = resolveGranularity(params.query.granularity, spanMs);
  const prevFromMs = fromMs - spanMs;
  const prevToMs = fromMs;

  // Facets across all known calls (for filter pickers)
  const providerSet = new Set<string>();
  const modelSet = new Set<string>();
  const projectMap = new Map<string, string>();
  for (const c of params.allCalls) {
    providerSet.add(c.provider);
    modelSet.add(c.model);
    projectMap.set(c.projectName, c.projectName);
  }

  const matchesScope = (c: EnrichedCall): boolean => {
    if (!params.query.includeExternalCli && c.isExternalCli) return false;
    if (params.query.providers.length > 0 && !params.query.providers.includes(c.provider)) return false;
    if (params.query.models.length > 0 && !params.query.models.includes(c.model)) return false;
    if (params.query.projectId && c.projectName !== params.query.projectId) return false;
    if (params.query.workspaceId && c.workspaceId !== params.query.workspaceId) return false;
    return true;
  };

  const scopedAll = params.allCalls.filter(matchesScope);
  const currentCalls = scopedAll.filter((c) => c.ts >= fromMs && c.ts <= toMs);
  const prevCalls = scopedAll.filter((c) => c.ts >= prevFromMs && c.ts < prevToMs);

  const totals = summarizeTokens(currentCalls);
  const previousTotals = summarizeTokens(prevCalls);
  const speed = summarizeSpeed(currentCalls, params.query.speedFilter);
  const previousSpeed = summarizeSpeed(prevCalls, params.query.speedFilter);

  const {
    events: cacheBustEvents,
    totalCount: cacheBustTotalCount,
    reasonCounts: cacheBustReasonCounts,
    bustedIds,
    extraCostUsd: cacheBustExtraCostUsd,
  } = detectCacheBusts(currentCalls, params.topology, params.settings, params.externalRates);
  const compactionCount = currentCalls.filter((c) => c.compacted).length;

  const series = buildTimeBuckets(
    currentCalls,
    fromMs,
    toMs,
    resolvedGranularity,
    params.query.speedFilter,
  );

  // Daily stats for anomalies, forecast, calendar365, streaks (cover custom ranges >365d ago too)
  const dailyMap = new Map<
    string,
    { workTokens: number; totalTokens: number; costUsd: number; requests: number; byModel: Map<string, number> }
  >();
  const punchcard7x24 = new Array<number>(168).fill(0);
  const calStart = now - 364 * DAY_MS;
  const dailyCutoff = Math.min(calStart, fromMs);

  for (const c of scopedAll) {
    if (c.ts >= dailyCutoff) {
      const iso = formatDateIso(c.ts);
      let d = dailyMap.get(iso);
      if (!d) {
        d = { workTokens: 0, totalTokens: 0, costUsd: 0, requests: 0, byModel: new Map() };
        dailyMap.set(iso, d);
      }
      d.workTokens += c.workTokens;
      d.totalTokens += c.totalTokens;
      d.costUsd += c.costUsd;
      d.requests += 1;
      d.byModel.set(c.model, (d.byModel.get(c.model) ?? 0) + c.workTokens);
    }
  }
  for (const c of currentCalls) {
    const dt = new Date(c.ts);
    const weekday = (dt.getDay() + 6) % 7; // Mon=0..Sun=6
    punchcard7x24[weekday * 24 + dt.getHours()]! += c.workTokens;
  }

  // Calendar 365 & Streaks
  const calendar365: DashboardReport["calendar365"] = [];
  let longestStreakDays = 0;
  let runningStreak = 0;
  const fromIso = formatDateIso(fromMs);
  const toIso = formatDateIso(toMs);
  for (let i = 364; i >= 0; i -= 1) {
    const ts = now - i * DAY_MS;
    const iso = formatDateIso(ts);
    const d = dailyMap.get(iso);
    const reqs = d?.requests ?? 0;
    if (reqs > 0) {
      runningStreak += 1;
      if (runningStreak > longestStreakDays) longestStreakDays = runningStreak;
    } else {
      runningStreak = 0;
    }
    calendar365.push({
      date: iso,
      workTokens: Math.round(d?.workTokens ?? 0),
      totalTokens: Math.round(d?.totalTokens ?? 0),
      costUsd: round4(d?.costUsd ?? 0),
      requests: reqs,
    });
  }
  // Current streak ending today or yesterday
  let streakDays = 0;
  for (let i = calendar365.length - 1; i >= 0; i -= 1) {
    if (calendar365[i]!.requests > 0) streakDays += 1;
    else if (i === calendar365.length - 1) continue; // allow today to not have started yet
    else break;
  }

  // Active days & anomaly days within selected range (works for any date range, even >1y ago)
  const windowDays = [...dailyMap.entries()]
    .filter(([iso, d]) => iso >= fromIso && iso <= toIso && d.requests > 0)
    .map(([date, d]) => ({
      date,
      workTokens: Math.round(d.workTokens),
      totalTokens: Math.round(d.totalTokens),
      costUsd: round4(d.costUsd),
      requests: d.requests,
    }));
  const activeInWindow = windowDays.length;
  const anomalies: AnomalyDay[] = [];
  if (windowDays.length >= 4) {
    const vals = windowDays.map((d) => d.workTokens);
    const mean = vals.reduce((s, v) => s + v, 0) / vals.length;
    const variance = vals.reduce((s, v) => s + (v - mean) ** 2, 0) / vals.length;
    const std = Math.sqrt(variance);
    if (std > 0) {
      for (const d of windowDays) {
        const z = (d.workTokens - mean) / std;
        if (Math.abs(z) >= 1.45) {
          const dm = dailyMap.get(d.date)?.byModel;
          let topModel = "—";
          let topV = -1;
          if (dm) {
            for (const [m, v] of dm.entries()) {
              if (v > topV) {
                topV = v;
                topModel = m;
              }
            }
          }
          anomalies.push({
            date: d.date,
            workTokens: d.workTokens,
            totalTokens: d.totalTokens,
            costUsd: d.costUsd,
            requests: d.requests,
            zScore: Math.round(z * 100) / 100,
            direction: z >= 0 ? "high" : "low",
            topModel,
          });
        }
      }
      anomalies.sort((a, b) => Math.abs(b.zScore) - Math.abs(a.zScore));
    }
  }

  // 7-day rolling forecast
  const last14 = calendar365.slice(-14);
  const avg14Cost = last14.reduce((s, d) => s + d.costUsd, 0) / Math.max(1, last14.length);
  const avg14Work = last14.reduce((s, d) => s + d.workTokens, 0) / Math.max(1, last14.length);
  const forecast7d = Array.from({ length: 7 }, (_, idx) => {
    const ts = now + (idx + 1) * DAY_MS;
    return {
      label: formatDateShort(ts),
      costUsd: round4(avg14Cost),
      workTokens: Math.round(avg14Work),
    };
  });

  // Monthly budget burn
  const monthStart = new Date(now);
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);
  const daysInMonth = new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 0).getDate();
  const daysElapsed = Math.max(1, (now - monthStart.getTime()) / DAY_MS);
  const mtdCalls = scopedAll.filter((c) => c.ts >= monthStart.getTime());
  const mtdSum = summarizeTokens(mtdCalls);
  const dailyBurnUsd = mtdSum.costUsd / daysElapsed;
  const monthlyBudget = {
    budgetUsd: params.settings.monthlyBudgetUsd,
    mtdCostUsd: mtdSum.costUsd,
    mtdWorkTokens: mtdSum.workTokens,
    projectedMonthUsd: round4(dailyBurnUsd * daysInMonth),
    dailyBurnUsd: round4(dailyBurnUsd),
    daysElapsed: Math.round(daysElapsed * 10) / 10,
    daysInMonth,
  };

  // Rolling 5-hour billing block burn rate (consistent >= 15m denominator prevents 1-call spikes)
  const blockStart = now - 5 * HOUR_MS;
  const blockCalls = scopedAll.filter((c) => c.ts >= blockStart);
  const blockSum = summarizeTokens(blockCalls);
  const activeSpanMins =
    blockCalls.length > 0 ? Math.max(15, Math.min(300, (now - blockCalls[0]!.ts) / 60_000)) : 300;
  const billingBlock5h = {
    windowStartMs: blockStart,
    windowEndMs: now,
    workTokens: blockSum.workTokens,
    totalTokens: blockSum.totalTokens,
    costUsd: blockSum.costUsd,
    requests: blockSum.requests,
    tokensPerMin: blockCalls.length > 0 ? Math.round(blockSum.workTokens / activeSpanMins) : 0,
    usdPerHour: blockCalls.length > 0 ? round4(blockSum.costUsd / (activeSpanMins / 60)) : 0,
  };

  // Provider summaries with expandable model children
  const byProviderMap = new Map<string, EnrichedCall[]>();
  const byModelMap = new Map<string, EnrichedCall[]>();
  const provModelAgg = new Map<string, { work: number; cost: number }>();
  const projModelAgg = new Map<string, { work: number; cost: number }>();

  for (const c of currentCalls) {
    const pList = byProviderMap.get(c.provider) ?? [];
    pList.push(c);
    byProviderMap.set(c.provider, pList);

    const mList = byModelMap.get(c.model) ?? [];
    mList.push(c);
    byModelMap.set(c.model, mList);

    const pmKey = `${c.provider}\u0000${c.model}`;
    const pm = provModelAgg.get(pmKey) ?? { work: 0, cost: 0 };
    pm.work += c.workTokens;
    pm.cost += c.costUsd;
    provModelAgg.set(pmKey, pm);

    const prmKey = `${c.projectName}\u0000${c.model}`;
    const prm = projModelAgg.get(prmKey) ?? { work: 0, cost: 0 };
    prm.work += c.workTokens;
    prm.cost += c.costUsd;
    projModelAgg.set(prmKey, prm);
  }

  const providers: ProviderSummaryRow[] = [...byProviderMap.entries()]
    .map(([provider, list]) => {
      const s = summarizeTokens(list);
      const sp = summarizeSpeed(list, params.query.speedFilter);
      const childMap = new Map<string, EnrichedCall[]>();
      for (const c of list) {
        const arr = childMap.get(c.model) ?? [];
        arr.push(c);
        childMap.set(c.model, arr);
      }
      const children = [...childMap.entries()]
        .map(([model, mList]) => {
          const ms = summarizeTokens(mList);
          return {
            model,
            workTokens: ms.workTokens,
            totalTokens: ms.totalTokens,
            costUsd: ms.costUsd,
            requests: ms.requests,
          };
        })
        .sort((a, b) => b.workTokens - a.workTokens);

      return {
        provider,
        label: PROVIDER_LABELS[provider] ?? provider,
        requests: s.requests,
        workTokens: s.workTokens,
        cachedTokens: s.cachedTokens,
        totalTokens: s.totalTokens,
        costUsd: s.costUsd,
        cacheHitRate: s.cacheHitRate,
        p50TtftMs: sp.p50TtftMs,
        avgTps: sp.avgTps,
        children,
      };
    })
    .sort((a, b) => b.workTokens - a.workTokens);

  // Models table with sparklines and top tasks
  const models: ModelRow[] = [...byModelMap.entries()]
    .map(([model, list]) => {
      const s = summarizeTokens(list);
      const sp = summarizeSpeed(list, params.query.speedFilter);
      const provCounts = new Map<string, number>();
      const taskMap = new Map<string, { id: string; title: string; workTokens: number; costUsd: number }>();
      for (const c of list) {
        provCounts.set(c.provider, (provCounts.get(c.provider) ?? 0) + 1);
        const tId = c.workspaceId ?? `ext:${c.sessionId}`;
        const cur = taskMap.get(tId) ?? { id: tId, title: c.workspaceTitle, workTokens: 0, costUsd: 0 };
        cur.workTokens += c.workTokens;
        cur.costUsd += c.costUsd;
        taskMap.set(tId, cur);
      }
      const sortedProvs = [...provCounts.entries()].sort((a, b) => b[1] - a[1]).map(([p]) => p);
      const sparklineWork = series.map((b) => b.byModelWork[model] ?? 0);
      const sparklineCost = series.map((b) => b.byModelCost[model] ?? 0);

      return {
        model,
        providers: sortedProvs,
        primaryProvider: sortedProvs[0] ?? "unknown",
        requests: s.requests,
        input: s.input,
        output: s.output,
        cacheRead: s.cacheRead,
        cacheWrite: s.cacheWrite,
        cacheWriteLong: s.cacheWriteLong,
        reasoning: s.reasoning,
        workTokens: s.workTokens,
        cachedTokens: s.cachedTokens,
        totalTokens: s.totalTokens,
        costUsd: s.costUsd,
        cacheSavingsUsd: s.cacheSavingsUsd,
        costSource: s.costSource,
        cacheHitRate: s.cacheHitRate,
        cacheReuseRatio: s.cacheReuseRatio,
        avgTokensPerReq: s.requests > 0 ? Math.round(s.workTokens / s.requests) : 0,
        p50TtftMs: sp.p50TtftMs,
        p90TtftMs: sp.p90TtftMs,
        avgTps: sp.avgTps,
        exactSpeedSamples: sp.exactSampleCount,
        totalSpeedSamples: sp.sampleCount,
        sparklineWork,
        sparklineCost,
        topTasks: [...taskMap.values()]
          .sort((a, b) => b.workTokens - a.workTokens)
          .slice(0, 5)
          .map((t) => ({ ...t, costUsd: round4(t.costUsd) })),
      };
    })
    .sort((a, b) => b.workTokens - a.workTokens)
    .slice(0, 60);

  // Matrices (top 8 × top 8)
  const topModelNames = new Set(models.slice(0, 8).map((m) => m.model));
  const providerModelMatrix: MatrixCell[] = [];
  for (const [key, val] of provModelAgg.entries()) {
    const [row, col] = key.split("\u0000");
    if (row && col && topModelNames.has(col)) {
      providerModelMatrix.push({ row, col, value: Math.round(val.work), secondary: round4(val.cost) });
    }
  }

  // Speed by (model × thinkingLevel)
  const speedGroups = new Map<string, { model: string; provider: string; thinking: string | null; list: EnrichedCall[] }>();
  for (const c of currentCalls) {
    if (params.query.speedFilter === "exact" && c.speedFidelity !== "exact") continue;
    if (c.ttftMs == null && c.tps == null) continue;
    const key = `${c.model}|${c.provider}|${c.thinkingLevel ?? ""}`;
    let g = speedGroups.get(key);
    if (!g) {
      g = { model: c.model, provider: c.provider, thinking: c.thinkingLevel, list: [] };
      speedGroups.set(key, g);
    }
    g.list.push(c);
  }
  const speedByModel: SpeedModelRow[] = [...speedGroups.entries()]
    .map(([key, g]) => {
      const sp = summarizeSpeed(g.list, params.query.speedFilter);
      return {
        key,
        model: g.model,
        provider: g.provider,
        thinkingLevel: g.thinking,
        sampleCount: sp.sampleCount,
        exactCount: sp.exactSampleCount,
        p50TtftMs: sp.p50TtftMs,
        p90TtftMs: sp.p90TtftMs,
        p99TtftMs: sp.p99TtftMs,
        p50TtfatMs: sp.p50TtfatMs,
        avgTps: sp.avgTps,
        avgDurationMs: sp.avgTurnDurationMs,
      };
    })
    .filter((r) => r.p50TtftMs != null || r.avgTps != null)
    .sort((a, b) => (a.p50TtftMs ?? 999_999) - (b.p50TtftMs ?? 999_999))
    .slice(0, 30);

  // Context vs TTFT scatter (sampled up to 240 points)
  const speedPoints = currentCalls.filter(
    (c) =>
      c.ttftMs != null &&
      c.contextTokens > 0 &&
      (params.query.speedFilter !== "exact" || c.speedFidelity === "exact"),
  );
  const stride = Math.max(1, Math.ceil(speedPoints.length / 240));
  const contextVsTtft: ContextTtftPoint[] = [];
  for (let i = 0; i < speedPoints.length; i += stride) {
    const c = speedPoints[i]!;
    contextVsTtft.push({
      id: c.id,
      ts: c.ts,
      model: c.model,
      provider: c.provider,
      contextTokens: c.contextTokens,
      ttftMs: c.ttftMs!,
      tps: c.tps,
      fidelity: c.speedFidelity,
      cacheHitRate: c.cacheHitRate,
      taskTitle: c.workspaceTitle,
      agentId: c.paseoAgentId,
    });
  }

  // 24h × top-6 model TTFT heatmap
  const top6SpeedModels = new Set(models.slice(0, 6).map((m) => m.model));
  const hourModelTtft = new Map<string, number[]>();
  for (const c of speedPoints) {
    if (!top6SpeedModels.has(c.model)) continue;
    const h = String(new Date(c.ts).getHours()).padStart(2, "0");
    const key = `${c.model}\u0000${h}`;
    const arr = hourModelTtft.get(key) ?? [];
    arr.push(c.ttftMs!);
    hourModelTtft.set(key, arr);
  }
  const hourlyTtftHeatmap: MatrixCell[] = [];
  for (const [k, vals] of hourModelTtft.entries()) {
    const [row, col] = k.split("\u0000");
    if (row && col) {
      vals.sort((a, b) => a - b);
      hourlyTtftHeatmap.push({ row, col, value: percentile(vals, 0.5) ?? 0, secondary: vals.length });
    }
  }

  // Slow turns Top 40
  const slowTurns: SlowTurnRow[] = [...speedPoints]
    .sort((a, b) => (b.ttftMs ?? 0) - (a.ttftMs ?? 0))
    .slice(0, 40)
    .map((c) => ({
      id: c.id,
      ts: c.ts,
      model: c.model,
      provider: c.provider,
      ttftMs: c.ttftMs!,
      ttfatMs: c.ttfatMs,
      durationMs: c.durationMs,
      tps: c.tps,
      fidelity: c.speedFidelity,
      contextTokens: c.contextTokens,
      outputTokens: c.output,
      cacheHitRate: c.cacheHitRate,
      taskTitle: c.workspaceTitle,
      workspaceId: c.workspaceId,
      agentId: c.paseoAgentId,
      promptPreview: c.promptPreview,
    }));

  // 5-Level Task Tree: Project -> Workspace/Task -> Agent/Subagent Sessions -> Turns
  const { projects, tasks } = buildTaskHierarchy(currentCalls, bustedIds, params.query);

  const topProjectNames = new Set(projects.slice(0, 8).map((p) => p.projectName));
  const projectModelMatrix: MatrixCell[] = [];
  for (const [key, val] of projModelAgg.entries()) {
    const [row, col] = key.split("\u0000");
    if (row && col && topProjectNames.has(row) && topModelNames.has(col)) {
      projectModelMatrix.push({ row, col, value: Math.round(val.work), secondary: round4(val.cost) });
    }
  }

  const taskDurationHistogram = buildHistogram(
    tasks.map((t) => t.durationMs),
    [0, 60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000, 4 * 3_600_000],
    (ms) => (ms < 60_000 ? `${ms / 1000}s` : ms < 3_600_000 ? `${ms / 60_000}m` : `${ms / 3_600_000}h`),
  );
  const taskCostHistogram = buildHistogram(
    tasks.map((t) => t.costUsd),
    [0, 0.05, 0.25, 1, 5, 20],
    (u) => `$${u}`,
  );

  return {
    generatedAt: now,
    fromMs,
    toMs,
    resolvedGranularity,
    scanning: params.scanning,
    scanProgress: params.scanProgress,
    rateTableStatus: params.rateTableStatus,
    availableProviders: [...providerSet].sort(),
    availableModels: [...modelSet].sort(),
    availableProjects: [...projectMap.keys()].sort().map((n) => ({ id: n, name: n })),
    totals,
    previousTotals,
    speed,
    previousSpeed,
    activeDays: activeInWindow,
    streakDays,
    longestStreakDays,
    monthlyBudget,
    billingBlock5h,
    series,
    forecast7d,
    anomalies: anomalies.slice(0, 12),
    providers,
    models,
    providerModelMatrix,
    projectModelMatrix,
    speedByModel,
    contextVsTtft,
    hourlyTtftHeatmap,
    slowTurns,
    cacheBustEvents,
    cacheBustTotalCount,
    cacheBustReasonCounts,
    cacheBustExtraCostUsd,
    compactionCount,
    projects,
    tasks: tasks.slice(0, 120),
    taskDurationHistogram,
    taskCostHistogram,
    calendar365,
    punchcard7x24,
    liveActiveTurns: params.liveActiveTurns,
    quotas: params.quotas,
    sources: params.sources,
  };
}

function buildTaskHierarchy(
  calls: readonly EnrichedCall[],
  bustedIds: Set<string>,
  query: DashboardQuery,
): { projects: ProjectRow[]; tasks: TaskWorkspaceRow[] } {
  const byTask = new Map<string, EnrichedCall[]>();
  for (const c of calls) {
    const taskKey = c.workspaceId ? `ws:${c.workspaceId}` : `ext:${c.projectName}:${c.sessionId}`;
    const list = byTask.get(taskKey) ?? [];
    list.push(c);
    byTask.set(taskKey, list);
  }

  const search = query.taskSearch?.trim().toLowerCase() ?? "";
  const tasks: TaskWorkspaceRow[] = [];

  for (const [taskKey, list] of byTask.entries()) {
    const first = list[0]!;
    const last = list[list.length - 1]!;
    const primary = list.find((x) => !x.isExternalCli) ?? first;
    const sum = summarizeTokens(list);
    const spd = summarizeSpeed(list, query.speedFilter);

    // Group into Agent sessions inside this workspace/task
    const bySession = new Map<string, EnrichedCall[]>();
    for (const c of list) {
      const skey = c.paseoAgentId ?? c.sessionId;
      const arr = bySession.get(skey) ?? [];
      arr.push(c);
      bySession.set(skey, arr);
    }

    let mainAgentCount = 0;
    let subagentCount = 0;
    let mainTokens = 0;
    let subagentTokens = 0;
    const sessions: AgentSessionNode[] = [];

    for (const [skey, sList] of bySession.entries()) {
      const sSum = summarizeTokens(sList);
      const sSpd = summarizeSpeed(sList, query.speedFilter);
      const sFirst = sList[0]!;
      const sLast = sList[sList.length - 1]!;
      const isSub = sList.some((x) => x.isSubagent);
      if (isSub) {
        subagentCount += 1;
        subagentTokens += sSum.workTokens;
      } else {
        mainAgentCount += 1;
        mainTokens += sSum.workTokens;
      }
      const maxCtx = sList.reduce((m, x) => Math.max(m, x.contextTokens), 0);
      sessions.push({
        id: skey,
        paseoAgentId: sFirst.paseoAgentId,
        parentAgentId: sFirst.parentAgentId,
        isSubagent: isSub,
        title: sFirst.promptPreview || sFirst.workspaceTitle || skey.slice(0, 12),
        provider: sFirst.provider,
        models: [...new Set(sList.map((x) => x.model))],
        startMs: sFirst.ts,
        endMs: sLast.ts,
        durationMs: Math.max(0, sLast.ts - sFirst.ts),
        requests: sSum.requests,
        workTokens: sSum.workTokens,
        cachedTokens: sSum.cachedTokens,
        totalTokens: sSum.totalTokens,
        costUsd: sSum.costUsd,
        cacheHitRate: sSum.cacheHitRate,
        p50TtftMs: sSpd.p50TtftMs,
        avgTps: sSpd.avgTps,
        maxContextTokens: maxCtx,
        turns: sList.slice(-40).map((x) => toWaterfallRow(x, bustedIds)),
      });
    }

    // Main agents first, then subagents by spend
    sessions.sort((a, b) => Number(a.isSubagent) - Number(b.isSubagent) || b.workTokens - a.workTokens);

    const row: TaskWorkspaceRow = {
      id: taskKey,
      workspaceId: primary.workspaceId,
      projectName: primary.projectName,
      projectPath: primary.projectPath,
      title: primary.workspaceTitle,
      branch: primary.workspaceBranch,
      isExternalCli: primary.isExternalCli,
      status: primary.workspaceStatus,
      startMs: first.ts,
      endMs: last.ts,
      durationMs: Math.max(0, last.ts - first.ts),
      models: [...new Set(list.map((x) => x.model))],
      providers: [...new Set(list.map((x) => x.provider))],
      mainAgentCount: Math.max(1, mainAgentCount),
      subagentCount,
      mainTokens: Math.round(mainTokens),
      subagentTokens: Math.round(subagentTokens),
      requests: sum.requests,
      workTokens: sum.workTokens,
      cachedTokens: sum.cachedTokens,
      totalTokens: sum.totalTokens,
      costUsd: sum.costUsd,
      cacheSavingsUsd: sum.cacheSavingsUsd,
      cacheHitRate: sum.cacheHitRate,
      p50TtftMs: spd.p50TtftMs,
      avgTps: spd.avgTps,
      sessions,
    };

    if (search) {
      const hay = `${row.title} ${row.projectName} ${row.branch ?? ""} ${row.models.join(" ")}`.toLowerCase();
      if (!hay.includes(search)) continue;
    }
    tasks.push(row);
  }

  tasks.sort((a, b) => {
    switch (query.taskSortBy) {
      case "work":
        return b.workTokens - a.workTokens;
      case "total":
        return b.totalTokens - a.totalTokens;
      case "ttft":
        return (b.p50TtftMs ?? -1) - (a.p50TtftMs ?? -1);
      case "cacheHit":
        return a.cacheHitRate - b.cacheHitRate;
      case "recent":
        return b.endMs - a.endMs;
      case "cost":
      default:
        return b.costUsd - a.costUsd || b.workTokens - a.workTokens;
    }
  });

  // Roll up Projects
  const byProj = new Map<string, { path: string; tasks: Set<string>; calls: EnrichedCall[] }>();
  for (const c of calls) {
    let p = byProj.get(c.projectName);
    if (!p) {
      p = { path: c.projectPath, tasks: new Set(), calls: [] };
      byProj.set(c.projectName, p);
    }
    p.tasks.add(c.workspaceId ?? c.sessionId);
    p.calls.push(c);
  }
  const projects: ProjectRow[] = [...byProj.entries()]
    .map(([name, info]) => {
      const s = summarizeTokens(info.calls);
      const mCount = new Map<string, number>();
      for (const c of info.calls) mCount.set(c.model, (mCount.get(c.model) ?? 0) + c.workTokens);
      let topModel = "—";
      let topV = -1;
      for (const [m, v] of mCount.entries()) {
        if (v > topV) {
          topV = v;
          topModel = m;
        }
      }
      return {
        projectName: name,
        projectPath: info.path,
        taskCount: info.tasks.size,
        requests: s.requests,
        workTokens: s.workTokens,
        totalTokens: s.totalTokens,
        costUsd: s.costUsd,
        cacheHitRate: s.cacheHitRate,
        topModel,
      };
    })
    .sort((a, b) => b.workTokens - a.workTokens)
    .slice(0, 40);

  return { projects, tasks };
}

export function buildSidebarSummary(
  allCalls: readonly EnrichedCall[],
  settings: StudioSettings,
  activeTurnCount: number,
  scanning: boolean,
  now = Date.now(),
): SidebarSummary {
  const startOfDay = new Date(now);
  startOfDay.setHours(0, 0, 0, 0);
  const todayCalls = allCalls.filter((c) => c.ts >= startOfDay.getTime());
  const sum = summarizeTokens(todayCalls);
  const spd = summarizeSpeed(todayCalls, settings.speedMode);

  const byModel = new Map<string, number>();
  for (const c of todayCalls) byModel.set(c.model, (byModel.get(c.model) ?? 0) + c.workTokens);
  let topModelToday: string | null = null;
  let best = -1;
  for (const [m, v] of byModel.entries()) {
    if (v > best) {
      best = v;
      topModelToday = m;
    }
  }

  let monthlyBudgetPct: number | null = null;
  if (settings.monthlyBudgetUsd > 0) {
    const mStart = new Date(now);
    mStart.setDate(1);
    mStart.setHours(0, 0, 0, 0);
    const mtd = summarizeTokens(allCalls.filter((c) => c.ts >= mStart.getTime()));
    monthlyBudgetPct = Math.round((mtd.costUsd / settings.monthlyBudgetUsd) * 1000) / 10;
  }

  return {
    todayWorkTokens: sum.workTokens,
    todayTotalTokens: sum.totalTokens,
    todayCostUsd: sum.costUsd,
    todayCacheHitRate: sum.cacheHitRate,
    todayP50TtftMs: spd.p50TtftMs,
    todayAvgTps: spd.avgTps,
    activeTurnCount,
    scanning,
    topModelToday,
    monthlyBudgetPct,
    updatedAt: now,
  };
}

export function buildWorkspaceTelemetry(
  workspaceId: string,
  range: DatePreset,
  allCalls: readonly EnrichedCall[],
  topology: PaseoTopologySnapshot,
  activeTurns: readonly LiveActiveTurn[],
  now = Date.now(),
): WorkspaceTelemetry {
  const wsMeta = topology.workspacesById.get(workspaceId);
  const { fromMs, toMs } = resolveDateWindow(range, now);
  const matched = allCalls.filter(
    (c) =>
      c.ts >= fromMs &&
      c.ts <= toMs &&
      (c.workspaceId === workspaceId ||
        (!c.workspaceId && wsMeta?.directory && c.projectPath === wsMeta.directory)),
  );

  const totals = summarizeTokens(matched);
  const speed = summarizeSpeed(matched, "all");
  const { events, bustedIds } = detectCacheBusts(matched, topology);

  let mainAgentTokens = 0;
  let subagentTokens = 0;
  const byModel = new Map<string, EnrichedCall[]>();
  const bySession = new Map<string, EnrichedCall[]>();

  for (const c of matched) {
    if (c.isSubagent) subagentTokens += c.workTokens;
    else mainAgentTokens += c.workTokens;
    const mArr = byModel.get(c.model) ?? [];
    mArr.push(c);
    byModel.set(c.model, mArr);
    const skey = c.paseoAgentId ?? c.sessionId;
    const sArr = bySession.get(skey) ?? [];
    sArr.push(c);
    bySession.set(skey, sArr);
  }

  const models = [...byModel.entries()]
    .map(([model, list]) => {
      const s = summarizeTokens(list);
      const sp = summarizeSpeed(list, "all");
      return {
        model,
        provider: list[0]!.provider,
        workTokens: s.workTokens,
        totalTokens: s.totalTokens,
        costUsd: s.costUsd,
        requests: s.requests,
        cacheHitRate: s.cacheHitRate,
        p50TtftMs: sp.p50TtftMs,
      };
    })
    .sort((a, b) => b.workTokens - a.workTokens);

  const sessions: AgentSessionNode[] = [...bySession.entries()]
    .map(([skey, list]) => {
      const s = summarizeTokens(list);
      const sp = summarizeSpeed(list, "all");
      const f = list[0]!;
      const l = list[list.length - 1]!;
      return {
        id: skey,
        paseoAgentId: f.paseoAgentId,
        parentAgentId: f.parentAgentId,
        isSubagent: list.some((x) => x.isSubagent),
        title: f.promptPreview || f.workspaceTitle || skey.slice(0, 10),
        provider: f.provider,
        models: [...new Set(list.map((x) => x.model))],
        startMs: f.ts,
        endMs: l.ts,
        durationMs: Math.max(0, l.ts - f.ts),
        requests: s.requests,
        workTokens: s.workTokens,
        cachedTokens: s.cachedTokens,
        totalTokens: s.totalTokens,
        costUsd: s.costUsd,
        cacheHitRate: s.cacheHitRate,
        p50TtftMs: sp.p50TtftMs,
        avgTps: sp.avgTps,
        maxContextTokens: list.reduce((m, x) => Math.max(m, x.contextTokens), 0),
        turns: list.slice(-30).map((x) => toWaterfallRow(x, bustedIds)),
      };
    })
    .sort((a, b) => Number(a.isSubagent) - Number(b.isSubagent) || b.workTokens - a.workTokens);

  return {
    workspaceId,
    title: wsMeta?.title || matched[0]?.workspaceTitle || workspaceId.slice(0, 10),
    found: matched.length > 0 || Boolean(wsMeta),
    totals,
    speed,
    mainAgentTokens: Math.round(mainAgentTokens),
    subagentTokens: Math.round(subagentTokens),
    models,
    sessions,
    recentTurns: matched.slice(-40).reverse().map((c) => toWaterfallRow(c, bustedIds)),
    cacheBustCount: events.length,
    activeTurns: activeTurns.filter((t) => t.workspaceId === workspaceId),
  };
}

export function buildAgentTelemetry(
  agentId: string,
  allCalls: readonly EnrichedCall[],
  topology: PaseoTopologySnapshot,
  activeTurns: readonly LiveActiveTurn[],
): AgentTelemetry {
  const agentMeta = topology.agentsById.get(agentId);
  const matched = allCalls.filter(
    (c) => c.paseoAgentId === agentId || (agentMeta?.sessionId && c.sessionId === agentMeta.sessionId),
  );
  const totals = summarizeTokens(matched);
  const speed = summarizeSpeed(matched, "all");
  const { events, bustedIds } = detectCacheBusts(matched, topology);
  const last = matched[matched.length - 1];
  const maxContextTokens = matched.reduce((m, c) => Math.max(m, c.contextTokens), 0);

  return {
    agentId,
    workspaceId: agentMeta?.workspaceId ?? last?.workspaceId ?? null,
    title: agentMeta?.title ?? last?.workspaceTitle ?? agentId.slice(0, 10),
    provider: agentMeta?.provider ?? last?.provider ?? "unknown",
    model: agentMeta?.model ?? last?.model ?? "unknown",
    found: matched.length > 0 || Boolean(agentMeta),
    totals,
    speed,
    maxContextTokens,
    latestContextTokens: last?.contextTokens ?? 0,
    contextLimit: last?.contextLimit ?? null,
    turns: matched.slice(-80).reverse().map((c) => toWaterfallRow(c, bustedIds)),
    cacheBustCount: events.length,
    liveTurn: activeTurns.find((t) => t.agentId === agentId) ?? null,
  };
}

export function buildWorkspaceBadges(allCalls: readonly EnrichedCall[]): WorkspaceBadgeMap {
  const byWs = new Map<string, EnrichedCall[]>();
  for (const c of allCalls) {
    if (!c.workspaceId) continue;
    const arr = byWs.get(c.workspaceId) ?? [];
    arr.push(c);
    byWs.set(c.workspaceId, arr);
  }
  const out: WorkspaceBadgeMap = {};
  for (const [wsId, list] of byWs.entries()) {
    const s = summarizeTokens(list);
    const sp = summarizeSpeed(list, "all");
    out[wsId] = {
      workTokens: s.workTokens,
      totalTokens: s.totalTokens,
      costUsd: s.costUsd,
      cacheHitRate: s.cacheHitRate,
      p50TtftMs: sp.p50TtftMs,
    };
  }
  return out;
}

export function formatExportReport(
  format: "csv" | "json" | "markdown",
  report: DashboardReport,
): { filename: string; mimeType: string; content: string } {
  const stamp = `${formatDateIso(report.fromMs)}_to_${formatDateIso(report.toMs)}`;
  if (format === "json") {
    return {
      filename: `usage-lens-${stamp}.json`,
      mimeType: "application/json",
      content: JSON.stringify(report, null, 2),
    };
  }
  if (format === "csv") {
    const csvCell = (val: string) => `"${val.replace(/"/g, '""')}"`;
    const header = [
      "model",
      "provider",
      "requests",
      "input_tokens",
      "output_tokens",
      "cache_read_tokens",
      "cache_write_tokens",
      "work_tokens",
      "total_tokens",
      "cache_hit_rate",
      "p50_ttft_ms",
      "avg_tps",
      "cost_usd",
      "cache_savings_usd",
      "cost_source",
    ].join(",");
    const lines = report.models.map((m) =>
      [
        csvCell(m.model),
        csvCell(m.primaryProvider),
        m.requests,
        m.input,
        m.output,
        m.cacheRead,
        m.cacheWrite,
        m.workTokens,
        m.totalTokens,
        m.cacheHitRate.toFixed(4),
        m.p50TtftMs ?? "",
        m.avgTps ?? "",
        m.costUsd.toFixed(4),
        m.cacheSavingsUsd.toFixed(4),
        csvCell(m.costSource),
      ].join(","),
    );
    return {
      filename: `usage-lens-models-${stamp}.csv`,
      mimeType: "text/csv",
      content: [header, ...lines].join("\n"),
    };
  }

  // Markdown summary report
  const mdCell = (val: string) => val.replace(/\r?\n/g, " ").replace(/\|/g, "\\|").trim();
  const mdLines = [
    `# Usage Lens Report (${formatDateIso(report.fromMs)} → ${formatDateIso(report.toMs)})`,
    "",
    "## Summary",
    `- **Work Tokens (Input + Output)**: ${formatTokens(report.totals.workTokens)}`,
    `- **Total Tokens (incl. Cache)**: ${formatTokens(report.totals.totalTokens)}`,
    `- **Estimated Cost**: ${formatUsd(report.totals.costUsd, report.totals.unpricedTokens > 0)} (Cache Saved: ${formatUsd(report.totals.cacheSavingsUsd)})`,
    `- **Cache Hit Rate**: ${(report.totals.cacheHitRate * 100).toFixed(1)}% (Reuse ${report.totals.cacheReuseRatio}x)`,
    `- **Speed**: P50 TTFT ${report.speed.p50TtftMs != null ? `${Math.round(report.speed.p50TtftMs)}ms` : "—"} · P90 TTFT ${report.speed.p90TtftMs != null ? `${Math.round(report.speed.p90TtftMs)}ms` : "—"} · Avg TPS ${report.speed.avgTps != null ? `${report.speed.avgTps} tok/s` : "—"}`,
    `- **Requests / Active Days**: ${report.totals.requests} requests across ${report.activeDays} active days`,
    "",
    "## Models",
    "| Model | Provider | Requests | Work | Total | Cache Hit | P50 TTFT | Avg TPS | Cost |",
    "| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...report.models.slice(0, 20).map(
      (m) =>
        `| ${mdCell(m.model)} | ${mdCell(m.primaryProvider)} | ${m.requests} | ${formatTokens(m.workTokens)} | ${formatTokens(m.totalTokens)} | ${(m.cacheHitRate * 100).toFixed(1)}% | ${m.p50TtftMs != null ? `${Math.round(m.p50TtftMs)}ms` : "—"} | ${m.avgTps != null ? `${m.avgTps}` : "—"} | ${formatUsd(m.costUsd, m.costSource === "unpriced")} |`,
    ),
    "",
    "## Top Tasks",
    "| Task | Project | Models | Work | Cache Hit | Cost |",
    "| :--- | :--- | :--- | ---: | ---: | ---: |",
    ...report.tasks.slice(0, 15).map(
      (t) =>
        `| ${mdCell(t.title)} | ${mdCell(t.projectName)} | ${mdCell(t.models.slice(0, 2).join(", "))} | ${formatTokens(t.workTokens)} | ${(t.cacheHitRate * 100).toFixed(1)}% | ${formatUsd(t.costUsd)} |`,
    ),
  ];
  return {
    filename: `usage-lens-report-${stamp}.md`,
    mimeType: "text/markdown",
    content: mdLines.join("\n"),
  };
}

function round4(v: number): number {
  return Math.round(v * 10_000) / 10_000;
}
