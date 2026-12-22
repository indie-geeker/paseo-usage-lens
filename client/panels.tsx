import {
  useAgent,
  useWorkspace,
  type PluginAgentPanelProps,
  type PluginWorkspacePanelProps,
} from "@getpaseo/plugin/client";
import { Icon, Loading, ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { DatePreset } from "../shared/contracts";
import {
  formatMs,
  formatPct,
  formatPhaseLabel,
  formatProviderLabel,
  formatTokens,
  formatTps,
  formatUsd,
  shortModelName,
  t,
  type Locale,
} from "../shared/format";
import { withAlpha } from "../shared/palette";
import {
  CardFrame,
  fontSizes,
  PillGroup,
  ProgressMeterBar,
  TABULAR,
  TagBadge,
  type Theme,
} from "./charts";
import {
  useAgentTelemetry,
  useLivePulse,
  useLocale,
  useQuotaSnapshot,
  useStudioSettings,
  useWorkspaceTelemetry,
} from "./hooks";
import { QuotasView } from "./views/quotas";
import { TurnWaterfallItem } from "./views/tasks";

function PanelErrorBanner({
  theme,
  locale,
  error,
  onRetry,
}: {
  theme: Theme;
  locale: Locale;
  error: unknown;
  onRetry: () => void;
}) {
  const fs = fontSizes(theme);
  return (
    <View
      style={{
        backgroundColor: withAlpha(theme.colors.statusDanger, 0.12),
        borderColor: theme.colors.statusDanger,
        borderWidth: 1,
        borderRadius: 10,
        padding: 12,
        gap: 6,
      }}
    >
      <Text style={{ color: theme.colors.statusDanger, fontSize: fs.sm, fontWeight: "700" }}>
        {t(locale, "加载失败", "Failed to load data")}
      </Text>
      <Text style={{ color: theme.colors.foreground, fontSize: fs.xs }}>
        {error instanceof Error ? error.message : String(error)}
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={onRetry}
        style={({ pressed }) => ({
          alignSelf: "flex-start",
          paddingHorizontal: 10,
          paddingVertical: 5,
          borderRadius: 7,
          backgroundColor: theme.colors.surface2,
          borderWidth: 1,
          borderColor: theme.colors.border,
          opacity: pressed ? 0.78 : 1,
        })}
      >
        <Text style={{ color: theme.colors.accent, fontSize: fs.xs, fontWeight: "600" }}>
          {t(locale, "重试", "Retry")}
        </Text>
      </Pressable>
    </View>
  );
}

/** Standalone unified Remaining Quota Panel for Paseo Explorer / Workspace tab */
export function UsageQuotasPanel({ theme, layout, openScreen }: PluginWorkspacePanelProps) {
  const locale = useLocale();
  const fs = fontSizes(theme);
  const { values: settings } = useStudioSettings();
  const quotaQuery = useQuotaSnapshot(true);

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: layout.compact ? 12 : 14, gap: 10 }}
      >
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Icon name="Gauge" size={16} color={theme.colors.accent} />
            <Text style={{ color: theme.colors.foreground, fontSize: fs.base, fontWeight: "700" }}>
              {t(locale, "Usage Lens · 剩余额度", "Usage Lens · Quotas")}
            </Text>
          </View>
          {typeof openScreen === "function" ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => openScreen({ screenId: "lens", params: { tab: "quotas" } })}
              style={({ pressed }) => ({
                paddingHorizontal: 9,
                paddingVertical: 5,
                borderRadius: 7,
                backgroundColor: theme.colors.surface2,
                borderWidth: 1,
                borderColor: theme.colors.border,
                opacity: pressed ? 0.78 : 1,
              })}
            >
              <Text style={{ color: theme.colors.accent, fontSize: fs.xs, fontWeight: "600" }}>
                {t(locale, "全屏看板 →", "Open Lens →")}
              </Text>
            </Pressable>
          ) : null}
        </View>

        {!quotaQuery.data && quotaQuery.isPending ? (
          <View style={{ minHeight: 160, justifyContent: "center" }}>
            <Loading />
          </View>
        ) : quotaQuery.isError && !quotaQuery.data ? (
          <PanelErrorBanner
            theme={theme}
            locale={locale}
            error={quotaQuery.error}
            onRetry={() => void quotaQuery.refetch()}
          />
        ) : (
          <QuotasView
            theme={theme}
            locale={locale}
            compact
            snapshot={
              quotaQuery.data ?? { fetchedAt: new Date().toISOString(), providers: [] }
            }
            defaultMode={settings.quotaDisplayMode}
            onRefresh={() => void quotaQuery.refetch()}
            refreshing={quotaQuery.isFetching}
          />
        )}
      </ScrollView>
    </View>
  );
}

export function WorkspaceUsagePanel({
  theme,
  layout,
  workspaceId,
  tab,
  openScreen,
  navigation,
}: PluginWorkspacePanelProps) {
  const locale = useLocale();
  const fs = fontSizes(theme);
  const wsName = useWorkspace(workspaceId, (w) => w.title || w.name);
  const { setTitle } = tab;
  const [range, setRange] = useState<DatePreset>("all");

  useEffect(() => {
    setTitle(wsName ? `${t(locale, "用量", "Usage")}: ${wsName}` : null);
  }, [wsName, locale, setTitle]);

  useLivePulse();
  const { data, isPending, isFetching, isError, error, refetch } = useWorkspaceTelemetry(
    workspaceId,
    range,
  );

  const subRatio =
    data && data.mainAgentTokens + data.subagentTokens > 0
      ? data.subagentTokens / (data.mainAgentTokens + data.subagentTokens)
      : 0;

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: layout.compact ? 12 : 14, gap: 10 }}
      >
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: fs.base, fontWeight: "700" }}>
              {wsName || data?.title || t(locale, "当前任务用量", "Workspace Usage")}
            </Text>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs }}>
              {t(locale, "实时追踪本工作区主/子 Agent 用量与首字速度", "Live token, cache & TTFT metrics for this workspace")}
            </Text>
          </View>
          {typeof openScreen === "function" ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => openScreen({ screenId: "lens", params: { tab: "tasks" } })}
              style={({ pressed }) => ({
                paddingHorizontal: 9,
                paddingVertical: 5,
                borderRadius: 7,
                backgroundColor: theme.colors.surface2,
                borderWidth: 1,
                borderColor: theme.colors.border,
                opacity: pressed ? 0.78 : 1,
              })}
            >
              <Text style={{ color: theme.colors.accent, fontSize: fs.xs, fontWeight: "600" }}>
                {t(locale, "全屏看板 →", "Usage Lens →")}
              </Text>
            </Pressable>
          ) : null}
        </View>

        <PillGroup
          theme={theme}
          compact
          value={range}
          onChange={setRange}
          options={[
            { value: "all", label: t(locale, "全部", "All") },
            { value: "today", label: t(locale, "今日", "Today") },
            { value: "7d", label: t(locale, "7天", "7d") },
            { value: "30d", label: t(locale, "30天", "30d") },
          ]}
        />

        {isPending && !data ? (
          <View style={{ minHeight: 160, justifyContent: "center" }}>
            <Loading />
          </View>
        ) : isError && !data ? (
          <PanelErrorBanner
            theme={theme}
            locale={locale}
            error={error}
            onRetry={() => void refetch()}
          />
        ) : data ? (
          <View style={{ gap: 10, opacity: isFetching ? 0.92 : 1 }}>
            {data.activeTurns.length > 0 ? (
              <View
                style={{
                  backgroundColor: withAlpha(theme.colors.accent, 0.14),
                  borderColor: theme.colors.accent,
                  borderWidth: 1,
                  borderRadius: 9,
                  padding: 9,
                  gap: 4,
                }}
              >
                <Text style={{ color: theme.colors.accent, fontSize: fs.xs, fontWeight: "700" }}>
                  ● {t(locale, "本任务有活跃回合运行中", "Active turn in this workspace")}
                </Text>
                {data.activeTurns.map((at) => (
                  <Text key={at.agentId} style={[{ color: theme.colors.foreground, fontSize: fs.xs }, TABULAR]}>
                    {shortModelName(at.model)} ({formatPhaseLabel(at.phase, locale)}) ·{" "}
                    {at.ttftMs != null ? `TTFT ${formatMs(at.ttftMs)}` : t(locale, "等待首字…", "Waiting TTFT…")} ·{" "}
                    {formatMs(at.elapsedMs)}
                  </Text>
                ))}
              </View>
            ) : null}

            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              <MiniStatBox
                theme={theme}
                label={t(locale, "有效 Work", "Work Tokens")}
                value={formatTokens(data.totals.workTokens)}
                sub={`Total ${formatTokens(data.totals.totalTokens)}`}
              />
              <MiniStatBox
                theme={theme}
                label={t(locale, "预估费用", "Est. Cost")}
                value={formatUsd(data.totals.costUsd, data.totals.unpricedTokens > 0)}
                sub={`${t(locale, "省", "Saved")} ${formatUsd(data.totals.cacheSavingsUsd)}`}
              />
              <MiniStatBox
                theme={theme}
                label={t(locale, "缓存命中", "Cache Hit")}
                value={formatPct(data.totals.cacheHitRate)}
                sub={`${t(locale, "失效", "Busts")} ${data.cacheBustCount}`}
              />
              <MiniStatBox
                theme={theme}
                label="P50 TTFT"
                value={formatMs(data.speed.p50TtftMs)}
                sub={formatTps(data.speed.avgTps)}
              />
            </View>

            {data.subagentTokens > 0 ? (
              <CardFrame theme={theme} title={t(locale, "主 Agent vs 子 Agent 消耗", "Main vs Subagent Split")}>
                <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xs }, TABULAR]}>
                  {t(locale, "主 Agent", "Main")}: {formatTokens(data.mainAgentTokens)} ({formatPct(1 - subRatio, 0)}) ·{" "}
                  {t(locale, "子 Agent", "Subagents")}: {formatTokens(data.subagentTokens)} ({formatPct(subRatio, 0)})
                </Text>
                <ProgressMeterBar theme={theme} ratio={1 - subRatio} color={theme.colors.accent} height={7} />
              </CardFrame>
            ) : null}

            <CardFrame theme={theme} title={t(locale, "本任务所用模型", "Models Used")}>
              {data.models.length === 0 ? (
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs }}>
                  {t(locale, "暂未检测到该工作区的模型调用记录", "No model usage recorded for this workspace yet")}
                </Text>
              ) : (
                <View style={{ gap: 6 }}>
                  {data.models.map((m) => (
                    <View key={m.model} style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                      <Text numberOfLines={1} style={{ flex: 1, color: theme.colors.foreground, fontSize: fs.xs, fontWeight: "600" }}>
                        {shortModelName(m.model)}
                      </Text>
                      <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xs }, TABULAR]}>
                        {formatTokens(m.workTokens)} · {formatUsd(m.costUsd)} · {formatPct(m.cacheHitRate, 0)} · {formatMs(m.p50TtftMs)}
                      </Text>
                    </View>
                  ))}
                </View>
              )}
            </CardFrame>

            {data.sessions.length > 0 ? (
              <CardFrame theme={theme} title={t(locale, `会话与子 Agent (${data.sessions.length})`, `Sessions & Subagents (${data.sessions.length})`)}>
                <View style={{ gap: 6 }}>
                  {data.sessions.map((s) => (
                    <View
                      key={s.id}
                      style={{
                        flexDirection: "row",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 6,
                        paddingVertical: 4,
                        borderBottomWidth: 1,
                        borderBottomColor: withAlpha(theme.colors.border, 0.4),
                      }}
                    >
                      <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 5 }}>
                        <TagBadge
                          theme={theme}
                          label={s.isSubagent ? t(locale, "子", "Sub") : t(locale, "主", "Main")}
                          color={s.isSubagent ? theme.colors.statusWarning : theme.colors.accent}
                        />
                        <Text numberOfLines={1} style={{ flexShrink: 1, color: theme.colors.foreground, fontSize: fs.xs }}>
                          {s.title}
                        </Text>
                      </View>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xs }, TABULAR]}>
                          {formatTokens(s.workTokens)} · {formatUsd(s.costUsd)}
                        </Text>
                        {s.paseoAgentId && navigation?.openAgent ? (
                          <Pressable
                            accessibilityRole="button"
                            hitSlop={6}
                            onPress={() => navigation.openAgent({ agentId: s.paseoAgentId! })}
                          >
                            <Icon name="ArrowUpRight" size={14} color={theme.colors.accent} />
                          </Pressable>
                        ) : null}
                      </View>
                    </View>
                  ))}
                </View>
              </CardFrame>
            ) : null}

            {data.recentTurns.length > 0 ? (
              <CardFrame theme={theme} title={t(locale, "最近回合明细", "Recent Turns")}>
                <View style={{ gap: 5 }}>
                  {data.recentTurns.slice(0, 15).map((turn, idx) => (
                    <TurnWaterfallItem key={`${turn.id}-${idx}`} theme={theme} locale={locale} turn={turn} />
                  ))}
                </View>
              </CardFrame>
            ) : null}
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

export function AgentUsagePanel({ theme, layout, params, tab, openScreen }: PluginAgentPanelProps) {
  const locale = useLocale();
  const fs = fontSizes(theme);
  const agentId = params.agentId;
  const agentTitle = useAgent(agentId, (a) => a.title || a.model || a.provider);
  const { setTitle } = tab;

  useEffect(() => {
    setTitle(agentTitle ? `${t(locale, "诊断", "Telemetry")}: ${agentTitle}` : null);
  }, [agentTitle, locale, setTitle]);

  useLivePulse();
  const { data, isPending, isError, error, refetch } = useAgentTelemetry(agentId);

  const ctxFill =
    data?.contextLimit && data.contextLimit > 0
      ? data.latestContextTokens / data.contextLimit
      : null;

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: layout.compact ? 12 : 14, gap: 10 }}
      >
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: fs.base, fontWeight: "700" }}>
              {agentTitle || data?.title || agentId.slice(0, 10)}
            </Text>
            {data ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs }}>
                {formatProviderLabel(data.provider)} · {data.model}
              </Text>
            ) : null}
          </View>
          {typeof openScreen === "function" ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => openScreen({ screenId: "lens", params: { tab: "speed" } })}
              style={({ pressed }) => ({
                paddingHorizontal: 9,
                paddingVertical: 5,
                borderRadius: 7,
                backgroundColor: theme.colors.surface2,
                borderWidth: 1,
                borderColor: theme.colors.border,
                opacity: pressed ? 0.78 : 1,
              })}
            >
              <Text style={{ color: theme.colors.accent, fontSize: fs.xs, fontWeight: "600" }}>
                {t(locale, "速度看板 →", "Speed View →")}
              </Text>
            </Pressable>
          ) : null}
        </View>

        {isPending && !data ? (
          <View style={{ minHeight: 160, justifyContent: "center" }}>
            <Loading />
          </View>
        ) : isError && !data ? (
          <PanelErrorBanner
            theme={theme}
            locale={locale}
            error={error}
            onRetry={() => void refetch()}
          />
        ) : data ? (
          <>
            {data.liveTurn ? (
              <View
                style={{
                  backgroundColor: withAlpha(theme.colors.accent, 0.14),
                  borderColor: theme.colors.accent,
                  borderWidth: 1,
                  borderRadius: 9,
                  padding: 9,
                }}
              >
                <Text style={[{ color: theme.colors.accent, fontSize: fs.xs, fontWeight: "700" }, TABULAR]}>
                  ● {t(locale, "当前回合进行中", "Live Turn")} ({formatPhaseLabel(data.liveTurn.phase, locale)}) ·{" "}
                  {data.liveTurn.ttftMs != null
                    ? `TTFT ${formatMs(data.liveTurn.ttftMs)}`
                    : t(locale, "等待首字…", "Waiting TTFT…")}{" "}
                  · {formatMs(data.liveTurn.elapsedMs)}
                </Text>
              </View>
            ) : null}

            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              <MiniStatBox
                theme={theme}
                label="Work"
                value={formatTokens(data.totals.workTokens)}
                sub={`Total ${formatTokens(data.totals.totalTokens)}`}
              />
              <MiniStatBox
                theme={theme}
                label={t(locale, "费用", "Cost")}
                value={formatUsd(data.totals.costUsd, data.totals.unpricedTokens > 0)}
                sub={`${data.totals.requests} ${t(locale, "轮", "turns")}`}
              />
              <MiniStatBox
                theme={theme}
                label={t(locale, "缓存命中", "Cache Hit")}
                value={formatPct(data.totals.cacheHitRate)}
                sub={`${t(locale, "失效", "Busts")} ${data.cacheBustCount}`}
              />
              <MiniStatBox
                theme={theme}
                label="P50 TTFT"
                value={formatMs(data.speed.p50TtftMs)}
                sub={formatTps(data.speed.avgTps)}
              />
            </View>

            <CardFrame theme={theme} title={t(locale, "上下文窗口填充度", "Context Window Fill")}>
              <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                <Text style={[{ color: theme.colors.foreground, fontSize: fs.xs, fontWeight: "600" }, TABULAR]}>
                  {t(locale, "当前", "Latest")}: {formatTokens(data.latestContextTokens)}
                  {data.contextLimit ? ` / ${formatTokens(data.contextLimit)}` : ""}
                </Text>
                <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xs }, TABULAR]}>
                  {t(locale, "峰值", "Peak")}: {formatTokens(data.maxContextTokens)}
                </Text>
              </View>
              {ctxFill != null ? (
                <ProgressMeterBar
                  theme={theme}
                  ratio={ctxFill}
                  paceRatio={0.8}
                  color={
                    ctxFill >= 0.85
                      ? theme.colors.statusDanger
                      : ctxFill >= 0.65
                        ? theme.colors.statusWarning
                        : theme.colors.accent
                  }
                  height={8}
                />
              ) : null}
            </CardFrame>

            <CardFrame theme={theme} title={t(locale, `逐轮性能瀑布流 (${data.turns.length})`, `Turn Waterfall (${data.turns.length})`)}>
              {data.turns.length === 0 ? (
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs }}>
                  {t(locale, "暂无已记录回合", "No turns recorded yet")}
                </Text>
              ) : (
                <View style={{ gap: 5 }}>
                  {data.turns.map((turn, idx) => (
                    <TurnWaterfallItem key={`${turn.id}-${idx}`} theme={theme} locale={locale} turn={turn} />
                  ))}
                </View>
              )}
            </CardFrame>
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

function MiniStatBox({
  theme,
  label,
  value,
  sub,
}: {
  theme: Theme;
  label: string;
  value: string;
  sub: string;
}) {
  const fs = fontSizes(theme);
  return (
    <View
      style={{
        flex: 1,
        minWidth: 115,
        backgroundColor: theme.colors.surface1,
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: 9,
        padding: 9,
        gap: 2,
      }}
    >
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xxs }}>{label}</Text>
      <Text style={[{ color: theme.colors.foreground, fontSize: fs.lg, fontWeight: "700" }, TABULAR]}>
        {value}
      </Text>
      <Text numberOfLines={1} style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xxs }, TABULAR]}>
        {sub}
      </Text>
    </View>
  );
}
