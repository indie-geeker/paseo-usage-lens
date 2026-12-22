import { useMemo } from "react";
import { Pressable, Text, View } from "react-native";
import type { CacheBustEvent, DashboardReport } from "../../shared/contracts";
import {
  formatDateTimeShort,
  formatPct,
  formatTokens,
  formatUsd,
  shortModelName,
  t,
  type Locale,
} from "../../shared/format";
import { stableSeriesColor, withAlpha } from "../../shared/palette";
import {
  CardFrame,
  DeltaBadge,
  fontSizes,
  InteractiveStackedBarChart,
  LayeredAreaCurveChart,
  ProgressMeterBar,
  TABULAR,
  TagBadge,
  type StackedBarPoint,
  type Theme,
} from "../charts";

function bustReasonLabel(reason: CacheBustEvent["reason"], locale: Locale): string {
  switch (reason) {
    case "ttl_expired":
      return t(locale, "空闲超 TTL 过期", "Idle TTL Expired");
    case "model_switch":
      return t(locale, "切换模型/Provider", "Model / Provider Switch");
    case "compaction":
      return t(locale, "上下文压缩 Compaction", "Context Compaction");
    case "prefix_changed":
    default:
      return t(locale, "前缀/系统提示变动", "Prefix / Prompt Changed");
  }
}

export function CacheView({
  theme,
  locale,
  compact,
  report,
  onOpenAgent,
  onOpenWorkspace,
}: {
  theme: Theme;
  locale: Locale;
  compact: boolean;
  report: DashboardReport;
  onOpenAgent?: (agentId: string) => void;
  onOpenWorkspace?: (workspaceId: string) => void;
}) {
  const fs = fontSizes(theme);
  const freshColor = useMemo(() => stableSeriesColor(theme, "metric:input"), [theme]);

  const grossInputCost = report.totals.costUsd + report.totals.cacheSavingsUsd;
  const effectiveDiscount = grossInputCost > 0 ? report.totals.cacheSavingsUsd / grossInputCost : 0;
  const longTtlShare =
    report.totals.cacheWrite > 0 ? report.totals.cacheWriteLong / report.totals.cacheWrite : 0;

  const flowLegend = useMemo(
    () => [
      { key: "cr", label: t(locale, "缓存读", "Cache Read"), color: theme.colors.statusSuccess },
      { key: "cw", label: t(locale, "缓存写", "Cache Write"), color: theme.colors.statusWarning },
      { key: "in", label: t(locale, "新输入", "Fresh Input"), color: freshColor },
    ],
    [locale, theme.colors.statusSuccess, theme.colors.statusWarning, freshColor],
  );

  const flowBars: StackedBarPoint[] = useMemo(
    () =>
      report.series.map((b) => ({
        key: b.key,
        label: b.label,
        fullLabel: b.fullLabel,
        total: b.cacheRead + b.cacheWrite + b.input,
        metaLine: `${t(locale, "命中率", "Hit")} ${formatPct(b.cacheHitRate)} · ${t(locale, "节省", "Saved")} ${formatUsd(b.cacheSavingsUsd)}`,
        segments: [
          { key: "cr", label: t(locale, "缓存读", "Cache Read"), value: b.cacheRead, color: theme.colors.statusSuccess },
          { key: "cw", label: t(locale, "缓存写", "Cache Write"), value: b.cacheWrite, color: theme.colors.statusWarning },
          { key: "in", label: t(locale, "新输入", "Fresh Input"), value: b.input, color: freshColor },
        ],
      })),
    [report.series, theme.colors.statusSuccess, theme.colors.statusWarning, freshColor, locale],
  );

  const modelsByCache = useMemo(
    () =>
      [...report.models]
        .filter((m) => m.input + m.cacheRead + m.cacheWrite > 0)
        .sort((a, b) => b.cacheHitRate - a.cacheHitRate),
    [report.models],
  );

  const totalBusts = report.cacheBustTotalCount;
  const reasonCounts = report.cacheBustReasonCounts;

  return (
    <View style={{ gap: 12 }}>
      {/* KPI Row */}
      <View style={{ flexDirection: compact ? "column" : "row", gap: 10 }}>
        <CardFrame
          theme={theme}
          fill={!compact}
          title={t(locale, "综合缓存命中率", "Cache Hit Rate")}
          info={t(
            locale,
            "CacheRead / (FreshInput + CacheRead + CacheWrite)。大于 80% 表示前缀缓存健康稳定。",
            "CacheRead / (FreshInput + CacheRead + CacheWrite). >80% indicates healthy prompt caching.",
          )}
          trailing={
            <DeltaBadge
              theme={theme}
              current={report.totals.cacheHitRate}
              previous={report.previousTotals.cacheHitRate}
              locale={locale}
            />
          }
        >
          <Text style={[{ color: theme.colors.foreground, fontSize: fs.xxl, fontWeight: "700" }, TABULAR]}>
            {formatPct(report.totals.cacheHitRate)}
          </Text>
          <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xs }, TABULAR]}>
            {t(locale, "缓存读", "Read")} {formatTokens(report.totals.cacheRead)} · {t(locale, "缓存写", "Write")} {formatTokens(report.totals.cacheWrite)}
          </Text>
        </CardFrame>

        <CardFrame
          theme={theme}
          fill={!compact}
          title={t(locale, "缓存直接省钱", "Cache Savings")}
          info={t(
            locale,
            "按对应模型全价新输入与缓存读取单价之差计算，反映 Prompt Caching 实际节省费用。",
            "Computed as CacheRead × (FreshInputRate - CacheReadRate).",
          )}
        >
          <Text style={[{ color: theme.colors.statusSuccess, fontSize: fs.xxl, fontWeight: "700" }, TABULAR]}>
            {formatUsd(report.totals.cacheSavingsUsd)}
          </Text>
          <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xs }, TABULAR]}>
            {t(locale, "相对无缓存节省", "Effective discount")} {formatPct(effectiveDiscount)}
          </Text>
        </CardFrame>

        <CardFrame
          theme={theme}
          fill={!compact}
          title={t(locale, "缓存复用倍率 & TTL", "Reuse Multiplier & TTL")}
          info={t(
            locale,
            "复用倍率 = 缓存读 / 缓存写，越高说明每次写入被越多轮后续对话复用。",
            "Reuse = CacheRead / CacheWrite. Higher means each write is reused across more turns.",
          )}
        >
          <Text style={[{ color: theme.colors.foreground, fontSize: fs.xxl, fontWeight: "700" }, TABULAR]}>
            {report.totals.cacheReuseRatio}x
          </Text>
          <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xs }, TABULAR]}>
            {t(locale, "1h 长缓存占比", "1h long-TTL write")} {formatPct(longTtlShare)} · {t(locale, "压缩", "Compactions")} {report.compactionCount}
          </Text>
        </CardFrame>

        <CardFrame
          theme={theme}
          fill={!compact}
          title={t(locale, "缓存失效诊断", "Cache Busts Detected")}
        >
          <Text
            style={[
              {
                color:
                  totalBusts > 0
                    ? theme.colors.statusWarning
                    : theme.colors.statusSuccess,
                fontSize: fs.xxl,
                fontWeight: "700",
              },
              TABULAR,
            ]}
          >
            {totalBusts}
          </Text>
          <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xs }, TABULAR]}>
            {t(locale, "按单价估算多花", "Est. extra cost")} {formatUsd(report.cacheBustExtraCostUsd)}
          </Text>
        </CardFrame>
      </View>

      {/* Dual Trend: Cache Hit % line + Cache Flow bars */}
      <View style={{ flexDirection: compact ? "column" : "row", gap: 10 }}>
        <CardFrame
          theme={theme}
          fill={!compact}
          title={t(locale, "缓存命中率走势 (%)", "Cache Hit Rate Trend (%)")}
        >
          <LayeredAreaCurveChart
            theme={theme}
            labels={report.series.map((b) => b.label)}
            series={[
              {
                id: "hit",
                label: t(locale, "缓存命中率", "Cache Hit %"),
                color: theme.colors.statusSuccess,
                values: report.series.map((b) => Math.round(b.cacheHitRate * 1000) / 10),
              },
            ]}
            valueFormatter={(v) => `${v.toFixed(0)}%`}
            locale={locale}
          />
        </CardFrame>

        <CardFrame
          theme={theme}
          fill={!compact}
          title={t(locale, "输入侧结构：缓存读 / 缓存写 / 新输入", "Input Flow: Cache Read / Write / Fresh")}
        >
          <InteractiveStackedBarChart
            theme={theme}
            points={flowBars}
            legend={flowLegend}
            valueFormatter={formatTokens}
            locale={locale}
          />
        </CardFrame>
      </View>

      {/* Model Cache Ranking */}
      <CardFrame
        theme={theme}
        title={t(locale, "各模型缓存命中率与省钱排行", "Cache Efficiency by Model")}
      >
        {modelsByCache.length === 0 ? (
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.sm }}>
            {t(locale, "暂无模型缓存数据", "No model cache metrics")}
          </Text>
        ) : (
          <View style={{ gap: 8 }}>
            {modelsByCache.slice(0, 12).map((m) => {
              const barColor =
                m.cacheHitRate >= 0.8
                  ? theme.colors.statusSuccess
                  : m.cacheHitRate >= 0.5
                    ? theme.colors.statusWarning
                    : theme.colors.statusDanger;
              return (
                <View key={m.model} style={{ gap: 4 }}>
                  <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                    <Text numberOfLines={1} style={{ flex: 1, color: theme.colors.foreground, fontSize: fs.xs, fontWeight: "600" }}>
                      {m.model}
                    </Text>
                    <Text style={[{ color: theme.colors.foreground, fontSize: fs.xs }, TABULAR]}>
                      {formatPct(m.cacheHitRate)} · {m.cacheReuseRatio}x · {t(locale, "省", "Saved")} {formatUsd(m.cacheSavingsUsd)}
                    </Text>
                  </View>
                  <ProgressMeterBar theme={theme} ratio={m.cacheHitRate} paceRatio={0.8} color={barColor} height={6} />
                </View>
              );
            })}
          </View>
        )}
      </CardFrame>

      {/* Cache Busting Root-Cause Diagnostics */}
      <CardFrame
        theme={theme}
        title={t(
          locale,
          `缓存骤降 / 失效断点诊断${totalBusts > 15 ? ` (前 15 / 共 ${totalBusts} 次)` : ""}`,
          `Cache Busting Diagnostics${totalBusts > 15 ? ` (Top 15 / ${totalBusts})` : ""}`,
        )}
        subtitle={t(
          locale,
          "捕捉同会话内命中率从 ≥70% 骤降至 <30% 且发生大额重写的回合，按模型单价估算重写差价",
          "Detects drops from ≥70% to <30% hit rate with large cache rewrites and prices the cold-rewrite delta",
        )}
      >
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {(["ttl_expired", "model_switch", "compaction", "prefix_changed"] as const).map((r) => (
            <TagBadge
              key={r}
              theme={theme}
              label={`${bustReasonLabel(r, locale)}: ${reasonCounts[r]}`}
              color={reasonCounts[r] > 0 ? theme.colors.statusWarning : theme.colors.foregroundMuted}
            />
          ))}
        </View>

        {report.cacheBustEvents.length === 0 ? (
          <Text style={{ color: theme.colors.statusSuccess, fontSize: fs.xs }}>
            {t(locale, "✓ 本周期未检测到严重缓存失效断点，提示词前缀稳定性优秀。", "✓ No severe cache busting events detected in this range.")}
          </Text>
        ) : (
          <View style={{ gap: 6 }}>
            {report.cacheBustEvents.slice(0, 15).map((ev) => (
              <View
                key={ev.id}
                style={{
                  backgroundColor: theme.colors.surface2,
                  borderRadius: 8,
                  padding: 9,
                  gap: 4,
                  borderWidth: 1,
                  borderColor: withAlpha(theme.colors.statusWarning, 0.35),
                }}
              >
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 0 }}>
                    <TagBadge theme={theme} label={bustReasonLabel(ev.reason, locale)} color={theme.colors.statusWarning} />
                    <Text numberOfLines={1} style={{ flexShrink: 1, color: theme.colors.foreground, fontSize: fs.xs, fontWeight: "600" }}>
                      {ev.taskTitle}
                    </Text>
                  </View>
                  {ev.agentId && onOpenAgent ? (
                    <Pressable accessibilityRole="button" hitSlop={6} onPress={() => onOpenAgent(ev.agentId!)}>
                      <Text style={{ color: theme.colors.accent, fontSize: fs.xs, fontWeight: "600" }}>
                        {t(locale, "打开 Agent →", "Open →")}
                      </Text>
                    </Pressable>
                  ) : ev.workspaceId && onOpenWorkspace ? (
                    <Pressable accessibilityRole="button" hitSlop={6} onPress={() => onOpenWorkspace(ev.workspaceId!)}>
                      <Text style={{ color: theme.colors.accent, fontSize: fs.xs, fontWeight: "600" }}>
                        {t(locale, "进入任务 →", "Workspace →")}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
                <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xxs }, TABULAR]}>
                  {formatDateTimeShort(ev.ts)} · {shortModelName(ev.model)} · {formatPct(ev.prevHitRate, 0)} → {formatPct(ev.currHitRate, 0)} · {t(locale, "重写", "Rewrote")} {formatTokens(ev.cacheWriteTokens)} · {t(locale, "约多花", "Extra")} {formatUsd(ev.wastedCostUsd)}
                  {ev.idleGapSec != null && ev.idleGapSec > 0 ? ` · ${t(locale, "空闲", "Idle")} ${Math.round(ev.idleGapSec / 60)}m` : ""}
                </Text>
              </View>
            ))}
          </View>
        )}
      </CardFrame>
    </View>
  );
}
