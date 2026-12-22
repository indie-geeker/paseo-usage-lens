import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { Icon, Loading, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type {
  DashboardQuery,
  DatePreset,
  Granularity,
  MetricLens,
  SpeedSampleFilter,
} from "../shared/contracts";
import { formatDateIso, parseFlexibleDateMs, t } from "../shared/format";
import { withAlpha } from "../shared/palette";
import { fontSizes, TABULAR, TagBadge } from "./charts";
import { GlobalFilterBar } from "./date-picker";
import {
  useDashboardReport,
  useLivePulse,
  useLocale,
  useQuotaSnapshot,
  useRefreshMutation,
  useStudioSettings,
} from "./hooks";
import { CacheView } from "./views/cache";
import { ModelsView } from "./views/models";
import { OverviewView } from "./views/overview";
import { QuotasView } from "./views/quotas";
import { RhythmView } from "./views/rhythm";
import { SpeedView } from "./views/speed";
import { TasksView } from "./views/tasks";

export type LensTab = "overview" | "quotas" | "models" | "speed" | "cache" | "tasks" | "rhythm";

const TABS: { id: LensTab; icon: string; zh: string; en: string }[] = [
  { id: "overview", icon: "LayoutDashboard", zh: "总览与趋势", en: "Overview" },
  { id: "quotas", icon: "Gauge", zh: "剩余额度", en: "Quotas" },
  { id: "models", icon: "Layers", zh: "模型用量", en: "Models" },
  { id: "speed", icon: "Zap", zh: "首字速度 TTFT", en: "Speed (TTFT)" },
  { id: "cache", icon: "DatabaseZap", zh: "缓存命中", en: "Cache" },
  { id: "tasks", icon: "FolderKanban", zh: "各任务 Token", en: "Tasks" },
  { id: "rhythm", icon: "CalendarDays", zh: "节奏与报告", en: "Rhythm" },
];

function validTab(raw?: string): LensTab {
  if (
    raw === "overview" ||
    raw === "quotas" ||
    raw === "models" ||
    raw === "speed" ||
    raw === "cache" ||
    raw === "tasks" ||
    raw === "rhythm"
  ) {
    return raw;
  }
  return "overview";
}

export function UsageLensScreen({ theme, layout, params, navigation }: PluginScreenProps) {
  const locale = useLocale();
  const fs = fontSizes(theme);
  const toast = useToast();
  const { state: settingsState, values: settings } = useStudioSettings();

  const [tab, setTab] = useState<LensTab>(() => validTab(params.tab));
  const [range, setRange] = useState<DatePreset>(() => settings.defaultRange);
  const [fromMs, setFromMs] = useState<number | undefined>(undefined);
  const [toMs, setToMs] = useState<number | undefined>(undefined);
  const [granularity, setGranularity] = useState<Granularity>(() => settings.defaultGranularity);
  const [metric, setMetric] = useState<MetricLens>(() => settings.defaultMetric);
  const [providers, setProviders] = useState<string[]>([]);
  const [models, setModels] = useState<string[]>([]);
  const [projectId, setProjectId] = useState<string | undefined>(undefined);
  const [speedFilter, setSpeedFilter] = useState<SpeedSampleFilter>(() => settings.speedMode);
  const [includeExternalCli, setIncludeExternalCli] = useState(true);
  const [taskSearchInput, setTaskSearchInput] = useState("");
  const [debouncedTaskSearch, setDebouncedTaskSearch] = useState("");
  const [taskSortBy, setTaskSortBy] = useState<DashboardQuery["taskSortBy"]>("cost");

  // Sync user's saved defaults once settings finish async loading (without overriding user clicks)
  const appliedDefaultsRef = useRef(false);
  const userTouchedControlsRef = useRef(false);
  useEffect(() => {
    if (settingsState.status === "ready" && !appliedDefaultsRef.current) {
      appliedDefaultsRef.current = true;
      if (!userTouchedControlsRef.current) {
        setRange(settings.defaultRange);
        setGranularity(settings.defaultGranularity);
        setMetric(settings.defaultMetric);
        setSpeedFilter(settings.speedMode);
      }
    }
  }, [
    settingsState.status,
    settings.defaultRange,
    settings.defaultGranularity,
    settings.defaultMetric,
    settings.speedMode,
  ]);

  useEffect(() => {
    if (params.tab) setTab(validTab(params.tab));
  }, [params.tab]);

  // Debounce free-text search so typing never triggers rapid query churn
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedTaskSearch(taskSearchInput), 200);
    return () => clearTimeout(timer);
  }, [taskSearchInput]);

  // Exclude quotas from DashboardReport so filter/search changes never re-call providers.listUsage()
  const query: DashboardQuery = useMemo(
    () => ({
      range,
      fromMs: range === "custom" ? fromMs : undefined,
      toMs: range === "custom" ? toMs : undefined,
      granularity,
      providers,
      models,
      projectId,
      speedFilter,
      includeExternalCli,
      includeQuotas: false,
      taskSearch: debouncedTaskSearch || undefined,
      taskSortBy,
    }),
    [
      range,
      fromMs,
      toMs,
      granularity,
      providers,
      models,
      projectId,
      speedFilter,
      includeExternalCli,
      debouncedTaskSearch,
      taskSortBy,
    ],
  );

  const pulse = useLivePulse();
  const reportQuery = useDashboardReport(query, tab !== "quotas");
  const quotaQuery = useQuotaSnapshot(tab === "quotas" || tab === "overview");
  const refreshMut = useRefreshMutation();

  const report = reportQuery.data;

  // Latch non-empty facet lists (models ordered by usage first) so filter pills never jump
  const lastProvidersRef = useRef<string[]>([]);
  const lastModelsRef = useRef<string[]>([]);
  const lastProjectsRef = useRef<{ id: string; name: string }[]>([]);
  if (report?.availableProviders && report.availableProviders.length > 0) {
    lastProvidersRef.current = report.availableProviders;
  }
  if (report?.availableModels && report.availableModels.length > 0) {
    const byUsage = report.models.map((m) => m.model);
    const seen = new Set(byUsage);
    const rest = report.availableModels.filter((m) => !seen.has(m));
    lastModelsRef.current = [...byUsage, ...rest];
  }
  if (report?.availableProjects && report.availableProjects.length > 0) {
    lastProjectsRef.current = report.availableProjects;
  }

  const handleRefresh = async () => {
    try {
      if (tab === "quotas") {
        await quotaQuery.refetch();
        toast.show(t(locale, "已重载额度列表", "Reloaded quota snapshot"), { variant: "success" });
        return;
      }
      const res = await refreshMut.mutateAsync({ fullRescan: false, refreshRates: false });
      if (tab === "overview") void quotaQuery.refetch();
      toast.show(
        t(
          locale,
          `同步完成：${res.scannedFiles} 个更新文件 (${res.durationMs}ms)`,
          `Synced ${res.scannedFiles} updated files (${res.durationMs}ms)`,
        ),
        { variant: "success" },
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleJumpDate = (isoDate: string) => {
    userTouchedControlsRef.current = true;
    const s = parseFlexibleDateMs(isoDate, false);
    const e = parseFlexibleDateMs(isoDate, true);
    if (Number.isFinite(s) && Number.isFinite(e)) {
      setRange("custom");
      setFromMs(s);
      setToMs(e);
      setGranularity("hour");
      setTab("tasks");
    }
  };

  const handleFocusModel = (modelName: string) => {
    userTouchedControlsRef.current = true;
    setModels([modelName]);
    setTab("models");
  };

  const handleFocusTask = (taskTitle: string, workspaceId?: string | null) => {
    if (workspaceId && navigation?.openWorkspace) {
      navigation.openWorkspace({ workspaceId });
      return;
    }
    setTaskSearchInput(taskTitle);
    setTab("tasks");
  };

  const openAgent = navigation?.openAgent
    ? (agentId: string) => navigation.openAgent({ agentId })
    : undefined;
  const openWorkspace = navigation?.openWorkspace
    ? (workspaceId: string) => navigation.openWorkspace({ workspaceId })
    : undefined;

  const isUpdating = Boolean(report && reportQuery.isFetching && tab !== "quotas");
  const isScanning = Boolean(report?.scanning || pulse.scanState?.scanning);
  const activeQuotaSnapshot = quotaQuery.data ?? {
    fetchedAt: new Date().toISOString(),
    providers: [],
  };

  const headerSubtitle =
    tab === "quotas"
      ? quotaQuery.data
        ? (() => {
            const totalProviders = quotaQuery.data.providers.length;
            const totalPools = quotaQuery.data.providers.reduce((s, p) => s + p.groups.length, 0);
            const uncheckedCount = quotaQuery.data.providers.filter((p) => p.status === "not_fetched").length;
            const base = t(
              locale,
              `已连接 ${totalProviders} 个服务商 · 共 ${totalPools} 个额度池`,
              `${totalProviders} providers connected · ${totalPools} quota pools`,
            );
            return uncheckedCount > 0
              ? `${base} · ${t(locale, `${uncheckedCount} 个待手动刷新`, `${uncheckedCount} awaiting refresh`)}`
              : base;
          })()
        : t(locale, "正在读取 Paseo 原生额度…", "Loading Paseo native quotas…")
      : report
        ? `${formatDateIso(report.fromMs)} → ${formatDateIso(report.toMs)} · ${report.totals.requests} ${t(locale, "次模型调用", "calls")} · ${report.models.length} ${t(locale, "个模型", "models")} · ${report.tasks.length} ${t(locale, "个任务", "tasks")}`
        : t(locale, "正在加载本地统计与遥测数据…", "Loading local usage telemetry…");

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{
          padding: layout.compact ? 12 : 20,
          gap: 12,
          maxWidth: 1380,
          width: "100%",
          alignSelf: "center",
        }}
      >
        {/* Top Header */}
        <View
          style={{
            flexDirection: layout.compact ? "column" : "row",
            justifyContent: "space-between",
            alignItems: layout.compact ? "flex-start" : "center",
            gap: 8,
          }}
        >
          <View style={{ gap: 2 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 26 }}>
              <Icon name="Activity" size={20} color={theme.colors.accent} />
              <Text style={{ color: theme.colors.foreground, fontSize: fs.xl, fontWeight: "700" }}>
                Usage Lens
              </Text>
              {pulse.state.status === "live" ? (
                <TagBadge
                  theme={theme}
                  label={t(locale, "实时遥测", "LIVE")}
                  color={theme.colors.statusSuccess}
                />
              ) : null}
              {isScanning ? (
                <TagBadge
                  theme={theme}
                  label={t(
                    locale,
                    `扫描 ${pulse.scanState?.done ?? report?.scanProgress.done ?? 0}/${pulse.scanState?.total ?? report?.scanProgress.total ?? 8}`,
                    `Scan ${pulse.scanState?.done ?? report?.scanProgress.done ?? 0}/${pulse.scanState?.total ?? report?.scanProgress.total ?? 8}`,
                  )}
                  color={theme.colors.statusWarning}
                />
              ) : isUpdating ? (
                <TagBadge
                  theme={theme}
                  label={t(locale, "更新中…", "Updating…")}
                  color={theme.colors.accent}
                />
              ) : null}
            </View>
            <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xs, minHeight: 16 }, TABULAR]}>
              {headerSubtitle}
            </Text>
          </View>

          <Pressable
            accessibilityRole="button"
            disabled={refreshMut.isPending || (tab === "quotas" && quotaQuery.isFetching)}
            onPress={() => void handleRefresh()}
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              paddingHorizontal: 12,
              paddingVertical: 7,
              borderRadius: 8,
              backgroundColor: theme.colors.surface1,
              borderWidth: 1,
              borderColor: theme.colors.border,
              opacity: pressed ? 0.78 : 1,
            })}
          >
            <Icon name="RefreshCw" size={14} color={theme.colors.foreground} />
            <Text style={{ color: theme.colors.foreground, fontSize: fs.xs, fontWeight: "600" }}>
              {refreshMut.isPending || (tab === "quotas" && quotaQuery.isFetching)
                ? t(locale, "刷新中…", "Syncing…")
                : t(locale, "立即刷新", "Refresh")}
            </Text>
          </Pressable>
        </View>

        {/* Navigation Tabs */}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {TABS.map((item) => {
            const active = tab === item.id;
            return (
              <Pressable
                key={item.id}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => setTab(item.id)}
                style={({ pressed }) => ({
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  paddingHorizontal: layout.compact ? 10 : 12,
                  paddingVertical: layout.compact ? 6 : 8,
                  borderRadius: 9,
                  backgroundColor: active ? theme.colors.accent : theme.colors.surface1,
                  borderWidth: 1,
                  borderColor: active ? theme.colors.accent : theme.colors.border,
                  opacity: pressed ? 0.82 : 1,
                })}
              >
                <Icon
                  name={item.icon}
                  size={14}
                  color={active ? theme.colors.accentForeground : theme.colors.foregroundMuted}
                />
                <Text
                  style={{
                    color: active ? theme.colors.accentForeground : theme.colors.foreground,
                    fontSize: fs.sm,
                    fontWeight: "600",
                  }}
                >
                  {locale === "zh" ? item.zh : item.en}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* Global Filter Bar (kept mounted & stable for all analytics tabs) */}
        {tab !== "quotas" ? (
          <GlobalFilterBar
            theme={theme}
            locale={locale}
            compact={layout.compact}
            range={range}
            fromMs={fromMs}
            toMs={toMs}
            granularity={granularity}
            metric={metric}
            selectedProviders={providers}
            selectedModels={models}
            selectedProjectId={projectId}
            availableProviders={lastProvidersRef.current}
            availableModels={lastModelsRef.current}
            availableProjects={lastProjectsRef.current}
            onChangeRange={(nextRange, cFrom, cTo) => {
              userTouchedControlsRef.current = true;
              setRange(nextRange);
              if (nextRange === "custom" && cFrom && cTo) {
                setFromMs(cFrom);
                setToMs(cTo);
              }
            }}
            onChangeGranularity={(g) => {
              userTouchedControlsRef.current = true;
              setGranularity(g);
            }}
            onChangeMetric={(m) => {
              userTouchedControlsRef.current = true;
              setMetric(m);
            }}
            onToggleProvider={(p) =>
              setProviders((prev) =>
                prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p],
              )
            }
            onToggleModel={(m) =>
              setModels((prev) => (prev.includes(m) ? prev.filter((x) => x !== m) : [...prev, m]))
            }
            onSelectProject={setProjectId}
            onClearFilters={() => {
              setProviders([]);
              setModels([]);
              setProjectId(undefined);
              setGranularity("auto");
            }}
          />
        ) : null}

        {/* Body Content */}
        {tab === "quotas" ? (
          quotaQuery.isPending && !quotaQuery.data ? (
            <View style={{ minHeight: 240, justifyContent: "center" }}>
              <Loading />
            </View>
          ) : quotaQuery.isError && !quotaQuery.data ? (
            <View
              style={{
                backgroundColor: withAlpha(theme.colors.statusDanger, 0.12),
                borderColor: theme.colors.statusDanger,
                borderWidth: 1,
                borderRadius: 10,
                padding: 14,
                gap: 6,
              }}
            >
              <Text style={{ color: theme.colors.statusDanger, fontSize: fs.base, fontWeight: "700" }}>
                {t(locale, "加载额度失败", "Failed to load provider quotas")}
              </Text>
              <Text style={{ color: theme.colors.foreground, fontSize: fs.xs }}>
                {quotaQuery.error instanceof Error
                  ? quotaQuery.error.message
                  : String(quotaQuery.error)}
              </Text>
            </View>
          ) : (
            <QuotasView
              theme={theme}
              locale={locale}
              compact={layout.compact}
              snapshot={activeQuotaSnapshot}
              defaultMode={settings.quotaDisplayMode}
              onRefresh={() => void quotaQuery.refetch()}
              refreshing={quotaQuery.isFetching}
            />
          )
        ) : !report && reportQuery.isPending ? (
          <View style={{ minHeight: 260, justifyContent: "center" }}>
            <Loading />
          </View>
        ) : reportQuery.error && !report ? (
          <View
            style={{
              backgroundColor: withAlpha(theme.colors.statusDanger, 0.12),
              borderColor: theme.colors.statusDanger,
              borderWidth: 1,
              borderRadius: 10,
              padding: 14,
              gap: 6,
            }}
          >
            <Text style={{ color: theme.colors.statusDanger, fontSize: fs.base, fontWeight: "700" }}>
              {t(locale, "加载统计失败", "Failed to load usage report")}
            </Text>
            <Text style={{ color: theme.colors.foreground, fontSize: fs.xs }}>
              {reportQuery.error instanceof Error
                ? reportQuery.error.message
                : String(reportQuery.error)}
            </Text>
          </View>
        ) : report ? (
          <View style={{ opacity: isUpdating ? 0.92 : 1, gap: 12 }}>
            {report.totals.requests === 0 ? (
              <View
                style={{
                  backgroundColor: theme.colors.surface1,
                  borderColor: isScanning ? theme.colors.accent : theme.colors.border,
                  borderWidth: 1,
                  borderRadius: 10,
                  padding: 12,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                }}
              >
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{ color: theme.colors.foreground, fontSize: fs.sm, fontWeight: "600" }}>
                    {isScanning
                      ? t(locale, "正在扫描本地 CLI 历史日志，数据将自动呈现…", "Scanning local CLI transcripts — stats will populate automatically…")
                      : providers.length > 0 || models.length > 0 || projectId
                        ? t(locale, "当前筛选条件下暂无调用记录", "No calls match the active filters")
                        : t(locale, "所选时间范围内暂无用量记录", "No usage recorded in the selected window")}
                  </Text>
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs }}>
                    {providers.length > 0 || models.length > 0 || projectId
                      ? t(locale, "可尝试放宽日期范围或重置筛选条件。", "Try widening the date range or clearing filters.")
                      : t(locale, "可切换至「全部」范围，或在插件设置中检查已启用的本地日志源。", "Switch to All time or check enabled CLI scanners in Plugin Settings.")}
                  </Text>
                </View>
                {providers.length > 0 || models.length > 0 || projectId ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      setProviders([]);
                      setModels([]);
                      setProjectId(undefined);
                    }}
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 6,
                      borderRadius: 7,
                      backgroundColor: theme.colors.accent,
                    }}
                  >
                    <Text style={{ color: theme.colors.accentForeground, fontSize: fs.xs, fontWeight: "600" }}>
                      {t(locale, "重置筛选", "Clear Filters")}
                    </Text>
                  </Pressable>
                ) : range !== "all" ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      userTouchedControlsRef.current = true;
                      setRange("all");
                    }}
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 6,
                      borderRadius: 7,
                      backgroundColor: theme.colors.surface2,
                      borderWidth: 1,
                      borderColor: theme.colors.border,
                    }}
                  >
                    <Text style={{ color: theme.colors.foreground, fontSize: fs.xs, fontWeight: "600" }}>
                      {t(locale, "查看全部历史", "View All Time")}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}

            {tab === "overview" ? (
              <OverviewView
                theme={theme}
                locale={locale}
                compact={layout.compact}
                report={report}
                quotas={activeQuotaSnapshot}
                metric={metric}
                onJumpDate={handleJumpDate}
                onOpenQuotas={() => setTab("quotas")}
                onFocusModel={handleFocusModel}
              />
            ) : null}
            {tab === "models" ? (
              <ModelsView
                theme={theme}
                locale={locale}
                compact={layout.compact}
                report={report}
                metric={metric}
                onFocusTask={handleFocusTask}
              />
            ) : null}
            {tab === "speed" ? (
              <SpeedView
                theme={theme}
                locale={locale}
                compact={layout.compact}
                report={report}
                speedFilter={speedFilter}
                onChangeSpeedFilter={(next) => {
                  userTouchedControlsRef.current = true;
                  setSpeedFilter(next);
                }}
                onOpenAgent={openAgent}
                onOpenWorkspace={openWorkspace}
              />
            ) : null}
            {tab === "cache" ? (
              <CacheView
                theme={theme}
                locale={locale}
                compact={layout.compact}
                report={report}
                onOpenAgent={openAgent}
                onOpenWorkspace={openWorkspace}
              />
            ) : null}
            {tab === "tasks" ? (
              <TasksView
                theme={theme}
                locale={locale}
                compact={layout.compact}
                report={report}
                search={taskSearchInput}
                sortBy={taskSortBy}
                includeExternal={includeExternalCli}
                onChangeSearch={setTaskSearchInput}
                onChangeSort={setTaskSortBy}
                onToggleExternal={() => setIncludeExternalCli((v) => !v)}
                onOpenWorkspace={openWorkspace}
                onOpenAgent={openAgent}
                onFilterProject={(name) => setProjectId(name)}
              />
            ) : null}
            {tab === "rhythm" ? (
              <RhythmView
                theme={theme}
                locale={locale}
                compact={layout.compact}
                report={report}
                query={query}
                onJumpDate={handleJumpDate}
              />
            ) : null}
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}
