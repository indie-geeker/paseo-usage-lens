import { defineRpc, defineSettings, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

export const PROVIDER_IDS = [
  "claude",
  "codex",
  "agy",
  "pi",
  "omp",
  "opencode",
  "muse",
  "codebuddy",
] as const;

export type SourceProviderId = (typeof PROVIDER_IDS)[number];

export const PROVIDER_LABELS: Record<string, string> = {
  claude: "Claude Code",
  codex: "Codex",
  agy: "Antigravity (agy)",
  pi: "Pi",
  omp: "Oh My Pi",
  opencode: "OpenCode",
  muse: "Muse Code",
  codebuddy: "Codebuddy",
  paseo: "Paseo Live",
};

export const DatePresetSchema = z.enum([
  "1h",
  "24h",
  "today",
  "7d",
  "30d",
  "month",
  "12w",
  "12m",
  "all",
  "custom",
]);
export type DatePreset = z.infer<typeof DatePresetSchema>;

export const GranularitySchema = z.enum(["auto", "minute", "hour", "day", "week", "month"]);
export type Granularity = z.infer<typeof GranularitySchema>;

export const MetricLensSchema = z.enum(["work", "total", "cached", "cost", "requests"]);
export type MetricLens = z.infer<typeof MetricLensSchema>;

export const SpeedSampleFilterSchema = z.enum(["all", "exact"]);
export type SpeedSampleFilter = z.infer<typeof SpeedSampleFilterSchema>;

export const SpeedFidelitySchema = z.enum(["exact", "estimated", "none"]);
export type SpeedFidelity = z.infer<typeof SpeedFidelitySchema>;

export const CostSourceSchema = z.enum(["reported", "estimated", "mixed", "unpriced"]);
export type CostSource = z.infer<typeof CostSourceSchema>;

export const QuotaDisplayModeSchema = z.enum(["remaining", "used"]);
export type QuotaDisplayMode = z.infer<typeof QuotaDisplayModeSchema>;

export const SidebarPinnedQuotaLayoutSchema = z.enum(["compact", "rows"]);
export type SidebarPinnedQuotaLayout = z.infer<typeof SidebarPinnedQuotaLayoutSchema>;

export const CustomModelPriceSchema = z.object({
  model: z.string().trim().min(1).max(160),
  mapTo: z.string().trim().max(160).optional(),
  input: z.number().min(0).max(50_000).optional(),
  output: z.number().min(0).max(50_000).optional(),
  cacheRead: z.number().min(0).max(50_000).optional(),
  cacheWrite: z.number().min(0).max(50_000).optional(),
  cacheWriteLong: z.number().min(0).max(50_000).optional(),
});
export type CustomModelPrice = z.infer<typeof CustomModelPriceSchema>;

export const StudioSettingsSchema = z.object({
  language: z.enum(["auto", "zh", "en"]).default("auto"),
  defaultRange: DatePresetSchema.default("7d"),
  defaultGranularity: GranularitySchema.default("auto"),
  defaultMetric: MetricLensSchema.default("work"),
  quotaDisplayMode: QuotaDisplayModeSchema.default("remaining"),
  speedMode: SpeedSampleFilterSchema.default("all"),
  autoRefreshMinutes: z.number().int().min(0).max(1440).default(10),
  archiveRetentionDays: z.number().int().min(0).max(3650).default(0),
  monthlyBudgetUsd: z.number().min(0).max(1_000_000).default(0),
  budgetAlertPct: z.number().min(0).max(200).default(85),
  fetchLiteLlmRates: z.boolean().default(true),
  liveTelemetryEnabled: z.boolean().default(true),
  showComposerPill: z.boolean().default(false),
  showWorkspaceBadge: z.boolean().default(false),
  showSidebarStats: z.boolean().default(true),
  pinnedQuotaWindows: z.array(z.string()).default([]),
  sidebarPinnedQuotaLayout: SidebarPinnedQuotaLayoutSchema.default("compact"),
  enabledProviders: z.array(z.string()).default([...PROVIDER_IDS]),
  customPrices: z.array(CustomModelPriceSchema).default([]),
});
export type StudioSettings = z.infer<typeof StudioSettingsSchema>;

export const lensSettings = defineSettings({
  id: "usage-lens-settings",
  scope: "host",
  version: 1,
  schema: StudioSettingsSchema,
});

// Unified Paseo Quotas schemas (always normalized 5h-first -> daily -> weekly -> monthly)
export const QuotaWindowKindSchema = z.enum(["5h", "daily", "weekly", "monthly", "other"]);
export type QuotaWindowKind = z.infer<typeof QuotaWindowKindSchema>;

export const QuotaToneSchema = z.enum(["default", "ok", "warning", "danger"]);

export const QuotaWindowSchema = z.object({
  id: z.string(),
  kind: QuotaWindowKindSchema,
  groupLabel: z.string().nullable(),
  label: z.string(),
  fullLabel: z.string(),
  shortLabel: z.string().nullable(),
  usedPct: z.number().nullable(),
  remainingPct: z.number().nullable(),
  paceUsedPct: z.number().nullable(),
  paceRemainingPct: z.number().nullable(),
  resetsAt: z.string().nullable(),
  durationSeconds: z.number().nullable(),
  runsOutAt: z.string().nullable(),
  shortfallPct: z.number().nullable(),
  tone: QuotaToneSchema,
});
export type QuotaWindow = z.infer<typeof QuotaWindowSchema>;

export const QuotaGroupSchema = z.object({
  id: z.string(),
  groupLabel: z.string().nullable(),
  displayTitle: z.string(),
  windows: z.array(QuotaWindowSchema),
  window5h: QuotaWindowSchema.nullable(),
  windowWeekly: QuotaWindowSchema.nullable(),
});
export type QuotaGroup = z.infer<typeof QuotaGroupSchema>;

export const QuotaBalanceSchema = z.object({
  id: z.string(),
  label: z.string(),
  used: z.number().nullable(),
  remaining: z.number().nullable(),
  limit: z.number().nullable(),
  unit: z.enum(["tokens", "usd", "credits", "requests"]),
  resetsAt: z.string().nullable(),
  tone: QuotaToneSchema,
});
export type QuotaBalance = z.infer<typeof QuotaBalanceSchema>;

export const QuotaDetailSchema = z.object({
  id: z.string(),
  label: z.string(),
  value: z.string(),
  tone: QuotaToneSchema,
});
export type QuotaDetail = z.infer<typeof QuotaDetailSchema>;

export const QuotaProviderStatusSchema = z.enum([
  "available",
  "not_fetched",
  "unavailable",
  "error",
]);
export type QuotaProviderStatus = z.infer<typeof QuotaProviderStatusSchema>;

export const QuotaRefreshModeSchema = z.enum(["automatic", "manual"]);
export type QuotaRefreshMode = z.infer<typeof QuotaRefreshModeSchema>;

export const QuotaProviderCardSchema = z.object({
  id: z.string(),
  reportId: z.string().nullable().default(null),
  providerId: z.string(),
  displayName: z.string(),
  planLabel: z.string().nullable(),
  accountLabel: z.string().nullable(),
  status: QuotaProviderStatusSchema,
  refreshMode: QuotaRefreshModeSchema.default("automatic"),
  fetchedAt: z.string().nullable(),
  error: z.string().nullable(),
  groups: z.array(QuotaGroupSchema),
  balances: z.array(QuotaBalanceSchema),
  details: z.array(QuotaDetailSchema),
});
export type QuotaProviderCard = z.infer<typeof QuotaProviderCardSchema>;

export const QuotaSnapshotSchema = z.object({
  fetchedAt: z.string(),
  providers: z.array(QuotaProviderCardSchema),
});
export type QuotaSnapshot = z.infer<typeof QuotaSnapshotSchema>;

export const DashboardQuerySchema = z.object({
  range: DatePresetSchema.default("7d"),
  fromMs: z.number().optional(),
  toMs: z.number().optional(),
  granularity: GranularitySchema.default("auto"),
  providers: z.array(z.string()).default([]),
  models: z.array(z.string()).default([]),
  projectId: z.string().optional(),
  workspaceId: z.string().optional(),
  speedFilter: SpeedSampleFilterSchema.default("all"),
  includeExternalCli: z.boolean().default(true),
  includeQuotas: z.boolean().default(true),
  taskSearch: z.string().optional(),
  taskSortBy: z.enum(["work", "total", "cost", "ttft", "cacheHit", "recent"]).default("cost"),
});
export type DashboardQuery = z.infer<typeof DashboardQuerySchema>;

export const TokenBreakdownSchema = z.object({
  requests: z.number(),
  input: z.number(),
  output: z.number(),
  cacheRead: z.number(),
  cacheWrite: z.number(),
  cacheWriteLong: z.number(),
  reasoning: z.number(),
  workTokens: z.number(),
  cachedTokens: z.number(),
  totalTokens: z.number(),
  reportedCostUsd: z.number(),
  estimatedCostUsd: z.number(),
  costUsd: z.number(),
  cacheSavingsUsd: z.number(),
  unpricedTokens: z.number(),
  unpricedModels: z.array(z.string()),
  costSource: CostSourceSchema,
  cacheHitRate: z.number(),
  cacheReuseRatio: z.number(),
});
export type TokenBreakdown = z.infer<typeof TokenBreakdownSchema>;

export const SpeedSummarySchema = z.object({
  sampleCount: z.number(),
  exactSampleCount: z.number(),
  estimatedSampleCount: z.number(),
  p50TtftMs: z.number().nullable(),
  p90TtftMs: z.number().nullable(),
  p99TtftMs: z.number().nullable(),
  minTtftMs: z.number().nullable(),
  maxTtftMs: z.number().nullable(),
  p50TtfatMs: z.number().nullable(),
  p90TtfatMs: z.number().nullable(),
  avgTps: z.number().nullable(),
  p50Tps: z.number().nullable(),
  p90Tps: z.number().nullable(),
  avgTurnDurationMs: z.number().nullable(),
  avgToolDurationMs: z.number().nullable(),
  avgThinkingDurationMs: z.number().nullable(),
  avgAnswerDurationMs: z.number().nullable(),
});
export type SpeedSummary = z.infer<typeof SpeedSummarySchema>;

export const TimeSeriesBucketSchema = z.object({
  key: z.string(),
  label: z.string(),
  fullLabel: z.string(),
  startMs: z.number(),
  endMs: z.number(),
  requests: z.number(),
  input: z.number(),
  output: z.number(),
  cacheRead: z.number(),
  cacheWrite: z.number(),
  reasoning: z.number(),
  workTokens: z.number(),
  cachedTokens: z.number(),
  totalTokens: z.number(),
  costUsd: z.number(),
  cacheSavingsUsd: z.number(),
  cacheHitRate: z.number(),
  p50TtftMs: z.number().nullable(),
  avgTps: z.number().nullable(),
  byModel: z.record(z.string(), z.number()),
  byModelWork: z.record(z.string(), z.number()),
  byModelCached: z.record(z.string(), z.number()),
  byModelCost: z.record(z.string(), z.number()),
  byModelReqs: z.record(z.string(), z.number()),
  byProvider: z.record(z.string(), z.number()),
  byProviderWork: z.record(z.string(), z.number()),
  byProviderCached: z.record(z.string(), z.number()),
  byProviderCost: z.record(z.string(), z.number()),
  byProviderReqs: z.record(z.string(), z.number()),
});
export type TimeSeriesBucket = z.infer<typeof TimeSeriesBucketSchema>;

export const ModelRowSchema = z.object({
  model: z.string(),
  providers: z.array(z.string()),
  primaryProvider: z.string(),
  requests: z.number(),
  input: z.number(),
  output: z.number(),
  cacheRead: z.number(),
  cacheWrite: z.number(),
  cacheWriteLong: z.number(),
  reasoning: z.number(),
  workTokens: z.number(),
  cachedTokens: z.number(),
  totalTokens: z.number(),
  costUsd: z.number(),
  cacheSavingsUsd: z.number(),
  costSource: CostSourceSchema,
  cacheHitRate: z.number(),
  cacheReuseRatio: z.number(),
  avgTokensPerReq: z.number(),
  p50TtftMs: z.number().nullable(),
  p90TtftMs: z.number().nullable(),
  avgTps: z.number().nullable(),
  exactSpeedSamples: z.number(),
  totalSpeedSamples: z.number(),
  sparklineWork: z.array(z.number()),
  sparklineCost: z.array(z.number()),
  topTasks: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      workTokens: z.number(),
      costUsd: z.number(),
    }),
  ),
});
export type ModelRow = z.infer<typeof ModelRowSchema>;

export const ProviderSummaryRowSchema = z.object({
  provider: z.string(),
  label: z.string(),
  requests: z.number(),
  workTokens: z.number(),
  cachedTokens: z.number(),
  totalTokens: z.number(),
  costUsd: z.number(),
  cacheHitRate: z.number(),
  p50TtftMs: z.number().nullable(),
  avgTps: z.number().nullable(),
  children: z.array(
    z.object({
      model: z.string(),
      workTokens: z.number(),
      totalTokens: z.number(),
      costUsd: z.number(),
      requests: z.number(),
    }),
  ),
});
export type ProviderSummaryRow = z.infer<typeof ProviderSummaryRowSchema>;

export const MatrixCellSchema = z.object({
  row: z.string(),
  col: z.string(),
  value: z.number(),
  secondary: z.number().optional(),
});

export const SpeedModelRowSchema = z.object({
  key: z.string(),
  model: z.string(),
  provider: z.string(),
  thinkingLevel: z.string().nullable(),
  sampleCount: z.number(),
  exactCount: z.number(),
  p50TtftMs: z.number().nullable(),
  p90TtftMs: z.number().nullable(),
  p99TtftMs: z.number().nullable(),
  p50TtfatMs: z.number().nullable(),
  avgTps: z.number().nullable(),
  avgDurationMs: z.number().nullable(),
});
export type SpeedModelRow = z.infer<typeof SpeedModelRowSchema>;

export const ContextTtftPointSchema = z.object({
  id: z.string(),
  ts: z.number(),
  model: z.string(),
  provider: z.string(),
  contextTokens: z.number(),
  ttftMs: z.number(),
  tps: z.number().nullable(),
  fidelity: SpeedFidelitySchema,
  cacheHitRate: z.number(),
  taskTitle: z.string(),
  agentId: z.string().nullable(),
});
export type ContextTtftPoint = z.infer<typeof ContextTtftPointSchema>;

export const SlowTurnRowSchema = z.object({
  id: z.string(),
  ts: z.number(),
  model: z.string(),
  provider: z.string(),
  ttftMs: z.number(),
  ttfatMs: z.number().nullable(),
  durationMs: z.number().nullable(),
  tps: z.number().nullable(),
  fidelity: SpeedFidelitySchema,
  contextTokens: z.number(),
  outputTokens: z.number(),
  cacheHitRate: z.number(),
  taskTitle: z.string(),
  workspaceId: z.string().nullable(),
  agentId: z.string().nullable(),
  promptPreview: z.string(),
});
export type SlowTurnRow = z.infer<typeof SlowTurnRowSchema>;

export const CacheBustEventSchema = z.object({
  id: z.string(),
  ts: z.number(),
  sessionId: z.string(),
  taskTitle: z.string(),
  workspaceId: z.string().nullable(),
  agentId: z.string().nullable(),
  model: z.string(),
  provider: z.string(),
  prevHitRate: z.number(),
  currHitRate: z.number(),
  cacheWriteTokens: z.number(),
  wastedCostUsd: z.number(),
  idleGapSec: z.number().nullable(),
  reason: z.enum(["ttl_expired", "model_switch", "compaction", "prefix_changed"]),
});
export type CacheBustEvent = z.infer<typeof CacheBustEventSchema>;

export const TurnWaterfallRowSchema = z.object({
  id: z.string(),
  ts: z.number(),
  model: z.string(),
  provider: z.string(),
  promptPreview: z.string(),
  input: z.number(),
  output: z.number(),
  cacheRead: z.number(),
  cacheWrite: z.number(),
  reasoning: z.number(),
  contextTokens: z.number(),
  contextLimit: z.number().nullable(),
  costUsd: z.number(),
  cacheHitRate: z.number(),
  ttftMs: z.number().nullable(),
  ttfatMs: z.number().nullable(),
  tps: z.number().nullable(),
  durationMs: z.number().nullable(),
  toolDurationMs: z.number().nullable(),
  toolCount: z.number(),
  speedFidelity: SpeedFidelitySchema,
  cacheBusted: z.boolean(),
  compacted: z.boolean(),
});
export type TurnWaterfallRow = z.infer<typeof TurnWaterfallRowSchema>;

export const AgentSessionNodeSchema = z.object({
  id: z.string(),
  paseoAgentId: z.string().nullable(),
  parentAgentId: z.string().nullable(),
  isSubagent: z.boolean(),
  title: z.string(),
  provider: z.string(),
  models: z.array(z.string()),
  startMs: z.number(),
  endMs: z.number(),
  durationMs: z.number(),
  requests: z.number(),
  workTokens: z.number(),
  cachedTokens: z.number(),
  totalTokens: z.number(),
  costUsd: z.number(),
  cacheHitRate: z.number(),
  p50TtftMs: z.number().nullable(),
  avgTps: z.number().nullable(),
  maxContextTokens: z.number(),
  turns: z.array(TurnWaterfallRowSchema),
});
export type AgentSessionNode = z.infer<typeof AgentSessionNodeSchema>;

export const TaskWorkspaceRowSchema = z.object({
  id: z.string(),
  workspaceId: z.string().nullable(),
  projectName: z.string(),
  projectPath: z.string(),
  title: z.string(),
  branch: z.string().nullable(),
  isExternalCli: z.boolean(),
  status: z.string(),
  startMs: z.number(),
  endMs: z.number(),
  durationMs: z.number(),
  models: z.array(z.string()),
  providers: z.array(z.string()),
  mainAgentCount: z.number(),
  subagentCount: z.number(),
  mainTokens: z.number(),
  subagentTokens: z.number(),
  requests: z.number(),
  workTokens: z.number(),
  cachedTokens: z.number(),
  totalTokens: z.number(),
  costUsd: z.number(),
  cacheSavingsUsd: z.number(),
  cacheHitRate: z.number(),
  p50TtftMs: z.number().nullable(),
  avgTps: z.number().nullable(),
  sessions: z.array(AgentSessionNodeSchema),
});
export type TaskWorkspaceRow = z.infer<typeof TaskWorkspaceRowSchema>;

export const ProjectRowSchema = z.object({
  projectName: z.string(),
  projectPath: z.string(),
  taskCount: z.number(),
  requests: z.number(),
  workTokens: z.number(),
  totalTokens: z.number(),
  costUsd: z.number(),
  cacheHitRate: z.number(),
  topModel: z.string(),
});
export type ProjectRow = z.infer<typeof ProjectRowSchema>;

export const HistogramBinSchema = z.object({
  label: z.string(),
  from: z.number(),
  to: z.number().nullable(),
  count: z.number(),
});
export type HistogramBin = z.infer<typeof HistogramBinSchema>;

export const AnomalyDaySchema = z.object({
  date: z.string(),
  workTokens: z.number(),
  totalTokens: z.number(),
  costUsd: z.number(),
  requests: z.number(),
  zScore: z.number(),
  direction: z.enum(["high", "low"]),
  topModel: z.string(),
});
export type AnomalyDay = z.infer<typeof AnomalyDaySchema>;

export const ScanSourceStatusSchema = z.object({
  provider: z.string(),
  label: z.string(),
  enabled: z.boolean(),
  filesScanned: z.number(),
  recordsStored: z.number(),
  lastScanAt: z.number().nullable(),
  errors: z.array(z.object({ source: z.string(), message: z.string() })),
});
export type ScanSourceStatus = z.infer<typeof ScanSourceStatusSchema>;

export const LiveActiveTurnSchema = z.object({
  agentId: z.string(),
  workspaceId: z.string().nullable(),
  title: z.string(),
  provider: z.string(),
  model: z.string(),
  startedAt: z.number(),
  elapsedMs: z.number(),
  ttftMs: z.number().nullable(),
  phase: z.enum(["waiting_first_token", "thinking", "responding", "running_tool"]),
});
export type LiveActiveTurn = z.infer<typeof LiveActiveTurnSchema>;

export const DashboardReportSchema = z.object({
  generatedAt: z.number(),
  fromMs: z.number(),
  toMs: z.number(),
  resolvedGranularity: z.enum(["minute", "hour", "day", "week", "month"]),
  scanning: z.boolean(),
  scanProgress: z.object({ done: z.number(), total: z.number() }),
  rateTableStatus: z.object({
    source: z.enum(["litellm", "builtin"]),
    fetchedAt: z.number().nullable(),
    modelCount: z.number(),
  }),
  availableProviders: z.array(z.string()),
  availableModels: z.array(z.string()),
  availableProjects: z.array(z.object({ id: z.string(), name: z.string() })),
  totals: TokenBreakdownSchema,
  previousTotals: TokenBreakdownSchema,
  speed: SpeedSummarySchema,
  previousSpeed: SpeedSummarySchema,
  activeDays: z.number(),
  streakDays: z.number(),
  longestStreakDays: z.number(),
  monthlyBudget: z.object({
    budgetUsd: z.number(),
    mtdCostUsd: z.number(),
    mtdWorkTokens: z.number(),
    projectedMonthUsd: z.number(),
    dailyBurnUsd: z.number(),
    daysElapsed: z.number(),
    daysInMonth: z.number(),
  }),
  billingBlock5h: z.object({
    windowStartMs: z.number(),
    windowEndMs: z.number(),
    workTokens: z.number(),
    totalTokens: z.number(),
    costUsd: z.number(),
    requests: z.number(),
    tokensPerMin: z.number(),
    usdPerHour: z.number(),
  }),
  series: z.array(TimeSeriesBucketSchema),
  forecast7d: z.array(z.object({ label: z.string(), costUsd: z.number(), workTokens: z.number() })),
  anomalies: z.array(AnomalyDaySchema),
  providers: z.array(ProviderSummaryRowSchema),
  models: z.array(ModelRowSchema),
  providerModelMatrix: z.array(MatrixCellSchema),
  projectModelMatrix: z.array(MatrixCellSchema),
  speedByModel: z.array(SpeedModelRowSchema),
  contextVsTtft: z.array(ContextTtftPointSchema),
  hourlyTtftHeatmap: z.array(MatrixCellSchema),
  slowTurns: z.array(SlowTurnRowSchema),
  cacheBustEvents: z.array(CacheBustEventSchema),
  cacheBustTotalCount: z.number(),
  cacheBustReasonCounts: z.object({
    ttl_expired: z.number(),
    model_switch: z.number(),
    compaction: z.number(),
    prefix_changed: z.number(),
  }),
  cacheBustExtraCostUsd: z.number(),
  compactionCount: z.number(),
  projects: z.array(ProjectRowSchema),
  tasks: z.array(TaskWorkspaceRowSchema),
  taskDurationHistogram: z.array(HistogramBinSchema),
  taskCostHistogram: z.array(HistogramBinSchema),
  calendar365: z.array(
    z.object({
      date: z.string(),
      workTokens: z.number(),
      totalTokens: z.number(),
      costUsd: z.number(),
      requests: z.number(),
    }),
  ),
  punchcard7x24: z.array(z.number()),
  liveActiveTurns: z.array(LiveActiveTurnSchema),
  quotas: QuotaSnapshotSchema,
  sources: z.array(ScanSourceStatusSchema),
});
export type DashboardReport = z.infer<typeof DashboardReportSchema>;

export const SidebarSummarySchema = z.object({
  todayWorkTokens: z.number(),
  todayTotalTokens: z.number(),
  todayCostUsd: z.number(),
  todayCacheHitRate: z.number(),
  todayP50TtftMs: z.number().nullable(),
  todayAvgTps: z.number().nullable(),
  activeTurnCount: z.number(),
  scanning: z.boolean(),
  topModelToday: z.string().nullable(),
  monthlyBudgetPct: z.number().nullable(),
  updatedAt: z.number(),
});
export type SidebarSummary = z.infer<typeof SidebarSummarySchema>;

export const WorkspaceTelemetrySchema = z.object({
  workspaceId: z.string(),
  title: z.string(),
  found: z.boolean(),
  totals: TokenBreakdownSchema,
  speed: SpeedSummarySchema,
  mainAgentTokens: z.number(),
  subagentTokens: z.number(),
  models: z.array(
    z.object({
      model: z.string(),
      provider: z.string(),
      workTokens: z.number(),
      totalTokens: z.number(),
      costUsd: z.number(),
      requests: z.number(),
      cacheHitRate: z.number(),
      p50TtftMs: z.number().nullable(),
    }),
  ),
  sessions: z.array(AgentSessionNodeSchema),
  recentTurns: z.array(TurnWaterfallRowSchema),
  cacheBustCount: z.number(),
  activeTurns: z.array(LiveActiveTurnSchema),
});
export type WorkspaceTelemetry = z.infer<typeof WorkspaceTelemetrySchema>;

export const AgentTelemetrySchema = z.object({
  agentId: z.string(),
  workspaceId: z.string().nullable(),
  title: z.string(),
  provider: z.string(),
  model: z.string(),
  found: z.boolean(),
  totals: TokenBreakdownSchema,
  speed: SpeedSummarySchema,
  maxContextTokens: z.number(),
  latestContextTokens: z.number(),
  contextLimit: z.number().nullable(),
  turns: z.array(TurnWaterfallRowSchema),
  cacheBustCount: z.number(),
  liveTurn: LiveActiveTurnSchema.nullable(),
});
export type AgentTelemetry = z.infer<typeof AgentTelemetrySchema>;

export const WorkspaceBadgeMapSchema = z.record(
  z.string(),
  z.object({
    workTokens: z.number(),
    totalTokens: z.number(),
    costUsd: z.number(),
    cacheHitRate: z.number(),
    p50TtftMs: z.number().nullable(),
  }),
);
export type WorkspaceBadgeMap = z.infer<typeof WorkspaceBadgeMapSchema>;

export const ExportReportOutputSchema = z.object({
  filename: z.string(),
  mimeType: z.string(),
  content: z.string(),
});

export const ClearHistoryScopeSchema = z.enum([
  "all",
  "older_than_7d",
  "older_than_30d",
  "older_than_90d",
  "older_than_180d",
  "older_than_365d",
  "before_date",
]);
export type ClearHistoryScope = z.infer<typeof ClearHistoryScopeSchema>;

export const StorageProviderStatSchema = z.object({
  provider: z.string(),
  label: z.string(),
  calls: z.number(),
  liveTurns: z.number(),
});
export type StorageProviderStat = z.infer<typeof StorageProviderStatSchema>;

export const StorageStatsSchema = z.object({
  totalCalls: z.number(),
  totalLiveTurns: z.number(),
  dbBytes: z.number(),
  oldestTs: z.number().nullable(),
  newestTs: z.number().nullable(),
  byProvider: z.array(StorageProviderStatSchema),
  globalCutoffMs: z.number().nullable(),
  providerCutoffsMs: z.record(z.string(), z.number()),
});
export type StorageStats = z.infer<typeof StorageStatsSchema>;

export const ClearHistoryInputSchema = z.object({
  scope: ClearHistoryScopeSchema,
  beforeMs: z.number().optional(),
  provider: z.string().optional(),
  preventReimport: z.boolean().default(true),
  vacuum: z.boolean().default(true),
});
export type ClearHistoryInput = z.infer<typeof ClearHistoryInputSchema>;

export const ClearHistoryResultSchema = z.object({
  ok: z.boolean(),
  deletedCalls: z.number(),
  deletedLiveTurns: z.number(),
  cutoffAppliedMs: z.number().nullable(),
  storage: StorageStatsSchema,
});
export type ClearHistoryResult = z.infer<typeof ClearHistoryResultSchema>;

// RPC Contracts (strict lowercase kebab-case)
export const getDashboardReportRpc = defineRpc({
  name: "lens.report",
  input: DashboardQuerySchema,
  output: DashboardReportSchema,
});

export const getQuotaSnapshotRpc = defineRpc({
  name: "lens.quotas",
  input: z.object({}),
  output: QuotaSnapshotSchema,
});

export const refreshProviderQuotaRpc = defineRpc({
  name: "lens.refresh-provider-quota",
  input: z.object({
    reportId: z.string().min(1).optional(),
    providerId: z.string().min(1),
    displayName: z.string().min(1),
  }),
  output: QuotaProviderCardSchema,
});

export const getSidebarSummaryRpc = defineRpc({
  name: "lens.sidebar-summary",
  input: z.object({}),
  output: SidebarSummarySchema,
});

export const getWorkspaceTelemetryRpc = defineRpc({
  name: "lens.workspace-telemetry",
  input: z.object({ workspaceId: z.string(), range: DatePresetSchema.default("all") }),
  output: WorkspaceTelemetrySchema,
});

export const getAgentTelemetryRpc = defineRpc({
  name: "lens.agent-telemetry",
  input: z.object({ agentId: z.string() }),
  output: AgentTelemetrySchema,
});

export const getWorkspaceBadgesRpc = defineRpc({
  name: "lens.workspace-badges",
  input: z.object({}),
  output: WorkspaceBadgeMapSchema,
});

export const triggerRefreshRpc = defineRpc({
  name: "lens.refresh",
  input: z.object({ fullRescan: z.boolean().default(false), refreshRates: z.boolean().default(false) }),
  output: z.object({ ok: z.boolean(), scannedFiles: z.number(), durationMs: z.number() }),
});

export const exportReportRpc = defineRpc({
  name: "lens.export",
  input: z.object({
    format: z.enum(["csv", "json", "markdown"]),
    query: DashboardQuerySchema,
  }),
  output: ExportReportOutputSchema,
});

export const getStorageStatsRpc = defineRpc({
  name: "lens.storage-stats",
  input: z.object({}),
  output: StorageStatsSchema,
});

export const clearHistoryRpc = defineRpc({
  name: "lens.clear-history",
  input: ClearHistoryInputSchema,
  output: ClearHistoryResultSchema,
});

export const resetHistoryCutoffRpc = defineRpc({
  name: "lens.reset-history-cutoff",
  input: z.object({
    provider: z.string().optional(),
    rescan: z.boolean().default(true),
  }),
  output: z.object({
    ok: z.boolean(),
    storage: StorageStatsSchema,
  }),
});

// Real-time event stream for live dashboard / pill / sidebar updates
export const LivePulseEventSchema = z.object({
  kind: z.enum(["telemetry_updated", "scan_progress", "active_turn", "rates_updated"]),
  ts: z.number(),
  workspaceId: z.string().nullable().optional(),
  agentId: z.string().nullable().optional(),
  activeTurns: z.array(LiveActiveTurnSchema).optional(),
  scanProgress: z.object({ scanning: z.boolean(), done: z.number(), total: z.number() }).optional(),
});
export type LivePulseEvent = z.infer<typeof LivePulseEventSchema>;

export const livePulseSubscription = defineSubscription({
  name: "lens.live-pulse",
  input: z.object({}),
  event: LivePulseEventSchema,
});
