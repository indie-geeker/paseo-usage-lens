import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { DashboardReport, MetricLens, QuotaSnapshot } from "../../shared/contracts";
import {
  formatGranularityLabel,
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
} from "../../shared/format";
import {
  childSeriesColor,
  stableSeriesColor,
  withAlpha,
} from "../../shared/palette";
import {
  formatResetCountdown,
  normalizePoolLabel,
  quotaHeadroomLevel,
} from "../../shared/quotas";
import {
  CardFrame,
  DeltaBadge,
  fontSizes,
  InteractiveStackedBarChart,
  PillGroup,
  ProgressMeterBar,
  Sparkline,
  TABULAR,
  TagBadge,
  type StackedBarPoint,
  type Theme,
} from "../charts";
import { QuotaProviderRefreshButton } from "../quota-refresh";

type TrendMode = "composition" | "model" | "provider";

function metricFmt(metric: MetricLens): (v: number) => string {
  if (metric === "cost") return (v) => formatUsd(v);
  if (metric === "requests") return (v) => `${Math.round(v)}`;
  return formatTokens;
}

export function OverviewView({
  theme,
  locale,
  compact,
  report,
  quotas,
  metric,
  onJumpDate,
  onOpenQuotas,
  onFocusModel,
}: {
  theme: Theme;
  locale: Locale;
  compact: boolean;
  report: DashboardReport;
  quotas?: QuotaSnapshot;
  metric: MetricLens;
  onJumpDate?: (isoDate: string) => void;
  onOpenQuotas?: () => void;
  onFocusModel?: (model: string) => void;
}) {
  const fs = fontSizes(theme);
  const [trendMode, setTrendMode] = useState<TrendMode>("model");
  const [expandedProviders, setExpandedProviders] = useState<Record<string, boolean>>({});

  const activeQuotas =
    quotas && quotas.providers.length > 0 ? quotas : report.quotas;

  const tokenSpark = useMemo(
    () =>
      report.series.map((b) =>
        metric === "work"
          ? b.workTokens
          : metric === "cached"
            ? b.cachedTokens
            : metric === "cost"
              ? b.costUsd
              : metric === "requests"
                ? b.requests
                : b.totalTokens,
      ),
    [report.series, metric],
  );
  const ttftSpark = useMemo(() => report.series.map((b) => b.p50TtftMs ?? 0), [report.series]);
  const cacheSpark = useMemo(
    () => report.series.map((b) => Math.round(b.cacheHitRate * 100)),
    [report.series],
  );

  const compColors = useMemo(
    () => ({
      in: stableSeriesColor(theme, "metric:input"),
      out: stableSeriesColor(theme, "metric:output"),
      cr: theme.colors.statusSuccess,
      cw: theme.colors.statusWarning,
      cost: theme.colors.accent,
      reqs: theme.colors.accent,
    }),
    [theme],
  );

  const { stackedPoints, chartLegend } = useMemo(() => {
    const legendMap = new Map<string, { key: string; label: string; color: string }>();
    const addLegend = (key: string, label: string, color: string) => {
      if (!legendMap.has(key)) legendMap.set(key, { key, label, color });
    };

    const points: StackedBarPoint[] = report.series.map((b) => {
      const metaLine = `${b.requests} ${t(locale, "次请求", "reqs")} · ${t(locale, "缓存命中", "Cache")} ${formatPct(b.cacheHitRate)}${b.p50TtftMs != null ? ` · P50 TTFT ${formatMs(b.p50TtftMs)}` : ""}`;

      if (trendMode === "composition") {
        const segs =
          metric === "work"
            ? [
                { key: "in", label: t(locale, "新输入", "Fresh In"), value: b.input, color: compColors.in },
                { key: "out", label: t(locale, "输出", "Output"), value: b.output, color: compColors.out },
              ]
            : metric === "cached"
              ? [
                  { key: "cr", label: t(locale, "缓存读", "Cache Read"), value: b.cacheRead, color: compColors.cr },
                  { key: "cw", label: t(locale, "缓存写", "Cache Write"), value: b.cacheWrite, color: compColors.cw },
                ]
              : metric === "cost"
                ? [{ key: "cost", label: t(locale, "费用", "Cost"), value: b.costUsd, color: compColors.cost }]
                : metric === "requests"
                  ? [{ key: "reqs", label: t(locale, "请求", "Requests"), value: b.requests, color: compColors.reqs }]
                  : [
                      { key: "in", label: t(locale, "新输入", "Fresh In"), value: b.input, color: compColors.in },
                      { key: "out", label: t(locale, "输出", "Output"), value: b.output, color: compColors.out },
                      { key: "cw", label: t(locale, "缓存写", "Cache Write"), value: b.cacheWrite, color: compColors.cw },
                      { key: "cr", label: t(locale, "缓存读", "Cache Read"), value: b.cacheRead, color: compColors.cr },
                    ];
        for (const s of segs) addLegend(s.key, s.label, s.color);
        const total = segs.reduce((s, x) => s + x.value, 0);
        return { key: b.key, label: b.label, fullLabel: b.fullLabel, total, segments: segs, metaLine };
      }

      if (trendMode === "model") {
        const src =
          metric === "cost"
            ? b.byModelCost
            : metric === "total"
              ? b.byModel
              : metric === "cached"
                ? b.byModelCached
                : metric === "requests"
                  ? b.byModelReqs
                  : b.byModelWork;
        const entries = Object.entries(src)
          .filter(([, v]) => v > 0)
          .sort((a, z) => z[1] - a[1]);
        const segs = entries.slice(0, 7).map(([m, val]) => {
          const color = stableSeriesColor(theme, m);
          const label = shortModelName(m);
          addLegend(m, label, color);
          return { key: m, label, value: val, color };
        });
        const other = entries.slice(7).reduce((s, [, v]) => s + v, 0);
        if (other > 0) {
          addLegend("__other", t(locale, "其他", "Other"), theme.colors.foregroundMuted);
          segs.push({
            key: "__other",
            label: t(locale, "其他", "Other"),
            value: other,
            color: theme.colors.foregroundMuted,
          });
        }
        const total = segs.reduce((s, x) => s + x.value, 0);
        return { key: b.key, label: b.label, fullLabel: b.fullLabel, total, segments: segs, metaLine };
      }

      const src =
        metric === "cost"
          ? b.byProviderCost
          : metric === "total"
            ? b.byProvider
            : metric === "cached"
              ? b.byProviderCached
              : metric === "requests"
                ? b.byProviderReqs
                : b.byProviderWork;
      const segs = Object.entries(src)
        .filter(([, v]) => v > 0)
        .sort((a, z) => z[1] - a[1])
        .map(([p, val]) => {
          const color = stableSeriesColor(theme, `provider:${p}`);
          const label = formatProviderLabel(p);
          addLegend(p, label, color);
          return { key: p, label, value: val, color };
        });
      const total = segs.reduce((s, x) => s + x.value, 0);
      return { key: b.key, label: b.label, fullLabel: b.fullLabel, total, segments: segs, metaLine };
    });

    return { stackedPoints: points, chartLegend: [...legendMap.values()].slice(0, 8) };
  }, [report.series, trendMode, metric, locale, theme, compColors]);

  const primaryVal =
    metric === "work"
      ? report.totals.workTokens
      : metric === "cached"
        ? report.totals.cachedTokens
        : metric === "requests"
          ? report.totals.requests
          : metric === "cost"
            ? report.totals.costUsd
            : report.totals.totalTokens;
  const prevPrimaryVal =
    metric === "work"
      ? report.previousTotals.workTokens
      : metric === "cached"
        ? report.previousTotals.cachedTokens
        : metric === "requests"
          ? report.previousTotals.requests
          : metric === "cost"
            ? report.previousTotals.costUsd
            : report.previousTotals.totalTokens;

  const forecast7dCost = useMemo(
    () => report.forecast7d.reduce((s, d) => s + d.costUsd, 0),
    [report.forecast7d],
  );
  const forecast7dWork = useMemo(
    () => report.forecast7d.reduce((s, d) => s + d.workTokens, 0),
    [report.forecast7d],
  );

  return (
    <View style={{ gap: 12 }}>
      {/* Live active turns pulse banner */}
      {report.liveActiveTurns.length > 0 ? (
        <View
          style={{
            backgroundColor: withAlpha(theme.colors.accent, 0.12),
            borderColor: theme.colors.accent,
            borderWidth: 1,
            borderRadius: 10,
            padding: 10,
            gap: 6,
          }}
        >
          <Text style={{ color: theme.colors.accent, fontSize: fs.xs, fontWeight: "700" }}>
            ● {t(locale, `实时运行中 (${report.liveActiveTurns.length} 个回合)`, `Live active turns (${report.liveActiveTurns.length})`)}
          </Text>
          {report.liveActiveTurns.map((lt) => (
            <View key={lt.agentId} style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
              <Text numberOfLines={1} style={{ flex: 1, color: theme.colors.foreground, fontSize: fs.xs }}>
                {lt.title} · {shortModelName(lt.model)} ({formatPhaseLabel(lt.phase, locale)})
              </Text>
              <Text style={[{ color: theme.colors.foreground, fontSize: fs.xs, fontWeight: "600" }, TABULAR]}>
                {lt.ttftMs != null ? `TTFT ${formatMs(lt.ttftMs)}` : t(locale, "等待首字…", "Waiting TTFT…")} · {formatMs(lt.elapsedMs)}
              </Text>
            </View>
          ))}
        </View>
      ) : null}

      {/* KPI Pulse Grid */}
      <View style={{ flexDirection: compact ? "column" : "row", gap: 10 }}>
        <CardFrame
          theme={theme}
          fill={!compact}
          title={
            metric === "work"
              ? t(locale, "有效工作 Token", "Work Tokens")
              : metric === "cached"
                ? t(locale, "缓存 Token", "Cached Tokens")
                : metric === "requests"
                  ? t(locale, "调用请求次数", "Model Requests")
                  : metric === "cost"
                    ? t(locale, "所选周期费用", "Window Cost")
                    : t(locale, "全部 Token", "Total Tokens")
          }
          info={t(
            locale,
            "Work = 新输入 + 输出，剔除长会话中重复缓存重读，真实反映工作产出；Total 含全部缓存读/写。",
            "Work = Fresh Input + Output, avoiding cache re-read distortion; Total includes all cache reads & writes.",
          )}
          trailing={
            <DeltaBadge
              theme={theme}
              current={primaryVal}
              previous={prevPrimaryVal}
              invert={metric === "cost"}
              locale={locale}
            />
          }
        >
          <Text style={[{ color: theme.colors.foreground, fontSize: fs.xxl, fontWeight: "700" }, TABULAR]}>
            {metricFmt(metric)(primaryVal)}
          </Text>
          <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xs }, TABULAR]}>
            {t(locale, "总计", "Total")} {formatTokens(report.totals.totalTokens)} · {t(locale, "新入", "In")} {formatTokens(report.totals.input)} · {t(locale, "输出", "Out")} {formatTokens(report.totals.output)}
          </Text>
          <Sparkline values={tokenSpark} color={theme.colors.accent} />
        </CardFrame>

        <CardFrame
          theme={theme}
          fill={!compact}
          title={t(locale, "预估费用 & 缓存节省", "Cost & Cache Saved")}
          info={t(
            locale,
            "优先采用日志上报成本，其余按 LiteLLM 缓存费率表或自定义单价估算；+ 表示含未定价模型。",
            "Uses log-reported costs first, then cached LiteLLM / custom rates. A '+' indicates unpriced models exist.",
          )}
          trailing={<DeltaBadge theme={theme} current={report.totals.costUsd} previous={report.previousTotals.costUsd} invert locale={locale} />}
        >
          <Text style={[{ color: theme.colors.foreground, fontSize: fs.xxl, fontWeight: "700" }, TABULAR]}>
            {formatUsd(report.totals.costUsd, report.totals.unpricedTokens > 0)}
          </Text>
          <Text style={[{ color: theme.colors.statusSuccess, fontSize: fs.xs, fontWeight: "600" }, TABULAR]}>
            {t(locale, "缓存已省", "Cache saved")} {formatUsd(report.totals.cacheSavingsUsd)} · {report.totals.requests} {t(locale, "次请求", "reqs")}
          </Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xxs }}>
            {report.rateTableStatus.source === "litellm"
              ? t(locale, `费率源: LiteLLM (${report.rateTableStatus.modelCount} 模型)`, `Rates: LiteLLM (${report.rateTableStatus.modelCount} models)`)
              : t(locale, "费率源: 内置基准费率表", "Rates: Built-in canonical table")}
          </Text>
        </CardFrame>

        <CardFrame
          theme={theme}
          fill={!compact}
          title={t(locale, "缓存命中率", "Cache Hit Rate")}
          info={t(
            locale,
            "公式：CacheRead / (FreshInput + CacheRead + CacheWrite)。复用倍率 = CacheRead / CacheWrite。",
            "Formula: CacheRead / (FreshInput + CacheRead + CacheWrite). Reuse = CacheRead / CacheWrite.",
          )}
          trailing={<DeltaBadge theme={theme} current={report.totals.cacheHitRate} previous={report.previousTotals.cacheHitRate} locale={locale} />}
        >
          <Text style={[{ color: theme.colors.foreground, fontSize: fs.xxl, fontWeight: "700" }, TABULAR]}>
            {formatPct(report.totals.cacheHitRate)}
          </Text>
          <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xs }, TABULAR]}>
            {t(locale, "复用", "Reuse")} {report.totals.cacheReuseRatio}x · {t(locale, "失效", "Busts")} {report.cacheBustTotalCount}
          </Text>
          <Sparkline values={cacheSpark} color={theme.colors.statusSuccess} />
        </CardFrame>

        <CardFrame
          theme={theme}
          fill={!compact}
          title={t(locale, "首字速度 TTFT & TPS", "TTFT & Output TPS")}
          info={t(
            locale,
            "P50 为中位首字延迟，P90 为 90 分位尾延迟；净生成速度 TPS 扣除工具调用耗时。",
            "P50 median & P90 tail time-to-first-token; net output TPS excludes tool execution time.",
          )}
          trailing={<DeltaBadge theme={theme} current={report.speed.p50TtftMs} previous={report.previousSpeed.p50TtftMs} invert locale={locale} />}
        >
          <Text style={[{ color: theme.colors.foreground, fontSize: fs.xxl, fontWeight: "700" }, TABULAR]}>
            {formatMs(report.speed.p50TtftMs)}
          </Text>
          <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xs }, TABULAR]}>
            P90 {formatMs(report.speed.p90TtftMs)} · {formatTps(report.speed.avgTps)}
          </Text>
          <Sparkline values={ttftSpark} color={stableSeriesColor(theme, "metric:ttft")} />
        </CardFrame>
      </View>

      {/* Main Interactive Trend Chart */}
      <CardFrame
        theme={theme}
        title={t(locale, "用量趋势", "Usage Trend")}
        subtitle={t(
          locale,
          `粒度：${formatGranularityLabel(report.resolvedGranularity, locale)} · 点击任意柱体查看当期明细`,
          `Granularity: ${formatGranularityLabel(report.resolvedGranularity, locale)} · Tap any bar to inspect`,
        )}
        trailing={
          <PillGroup
            theme={theme}
            compact
            value={trendMode}
            onChange={setTrendMode}
            options={[
              { value: "model", label: t(locale, "按模型", "By Model") },
              { value: "provider", label: t(locale, "按工具", "By Tool") },
              { value: "composition", label: t(locale, "按构成", "By Type") },
            ]}
          />
        }
      >
        <InteractiveStackedBarChart
          theme={theme}
          points={stackedPoints}
          legend={chartLegend}
          valueFormatter={metricFmt(metric)}
          locale={locale}
        />
      </CardFrame>

      {/* Expandable Provider -> Model breakdown + Anomalies & Budget */}
      <View style={{ flexDirection: compact ? "column" : "row", gap: 10 }}>
        <CardFrame
          theme={theme}
          fill={!compact}
          title={t(locale, "按工具 / Agent 分解", "By Tool / Agent")}
          subtitle={t(locale, "点击工具展开旗下模型，点击模型可聚焦分析", "Tap a tool to expand models; tap any model to focus")}
        >
          {report.providers.length === 0 ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.sm }}>
              {t(locale, "所选范围内暂无记录", "No records in selected window")}
            </Text>
          ) : (
            <View style={{ gap: 8 }}>
              {report.providers.map((prov) => {
                const pColor = stableSeriesColor(theme, `provider:${prov.provider}`);
                const open = Boolean(expandedProviders[prov.provider]);
                const maxWork = Math.max(1, report.providers[0]?.workTokens ?? 1);
                return (
                  <View key={prov.provider} style={{ gap: 5 }}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ expanded: open }}
                      onPress={() =>
                        setExpandedProviders((prev) => ({ ...prev, [prov.provider]: !prev[prov.provider] }))
                      }
                      style={({ pressed }) => ({ gap: 4, opacity: pressed ? 0.8 : 1 })}
                    >
                      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                          <View style={{ width: 9, height: 9, borderRadius: 3, backgroundColor: pColor }} />
                          <Text style={{ color: theme.colors.foreground, fontSize: fs.sm, fontWeight: "600" }}>
                            {prov.label} {open ? "▾" : "▸"}
                          </Text>
                          <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xs }, TABULAR]}>
                            ({prov.children.length})
                          </Text>
                        </View>
                        <Text style={[{ color: theme.colors.foreground, fontSize: fs.xs, fontWeight: "600" }, TABULAR]}>
                          {formatTokens(prov.workTokens)} · {formatUsd(prov.costUsd)} · {formatPct(prov.cacheHitRate, 0)}
                        </Text>
                      </View>
                      <ProgressMeterBar theme={theme} ratio={prov.workTokens / maxWork} color={pColor} height={6} />
                    </Pressable>

                    {open ? (
                      <View style={{ paddingLeft: 16, gap: 4 }}>
                        {prov.children.map((ch, cIdx) => {
                          const cColor = childSeriesColor(theme, pColor, cIdx, prov.children.length);
                          return (
                            <Pressable
                              key={ch.model}
                              accessibilityRole="button"
                              disabled={!onFocusModel}
                              onPress={() => onFocusModel?.(ch.model)}
                              style={({ pressed }) => ({
                                flexDirection: "row",
                                justifyContent: "space-between",
                                alignItems: "center",
                                paddingVertical: 2,
                                opacity: pressed ? 0.72 : 1,
                              })}
                            >
                              <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
                                <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: cColor }} />
                                <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs, flexShrink: 1 }}>
                                  {ch.model}
                                </Text>
                              </View>
                              <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xs }, TABULAR]}>
                                {formatTokens(ch.workTokens)} · {formatUsd(ch.costUsd)} · {ch.requests} {t(locale, "次", "r")}
                                {onFocusModel ? " →" : ""}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </View>
          )}
        </CardFrame>

        <View style={{ flex: compact ? undefined : 1, gap: 10 }}>
          {/* Monthly Budget & 7d Forecast */}
          <CardFrame
            theme={theme}
            title={t(locale, "本月预算 & 7 日走势预测", "MTD Budget & 7-Day Projection")}
            subtitle={t(locale, "始终按当月实时累计计算（不受上方日期范围影响）", "Always tracks current calendar month MTD")}
            trailing={
              <TagBadge
                theme={theme}
                label={`${t(locale, "日均", "Daily")} ${formatUsd(report.monthlyBudget.dailyBurnUsd)}`}
                color={theme.colors.accent}
              />
            }
          >
            <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
              <Text style={[{ color: theme.colors.foreground, fontSize: fs.sm, fontWeight: "600" }, TABULAR]}>
                {t(locale, "本月已花", "MTD Spend")}: {formatUsd(report.monthlyBudget.mtdCostUsd)}
              </Text>
              <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xs }, TABULAR]}>
                {t(locale, "月末预测", "Projected")}: {formatUsd(report.monthlyBudget.projectedMonthUsd)}
              </Text>
            </View>
            {report.monthlyBudget.budgetUsd > 0 ? (
              <ProgressMeterBar
                theme={theme}
                ratio={report.monthlyBudget.mtdCostUsd / report.monthlyBudget.budgetUsd}
                paceRatio={report.monthlyBudget.daysElapsed / report.monthlyBudget.daysInMonth}
                color={
                  report.monthlyBudget.mtdCostUsd / report.monthlyBudget.budgetUsd >= 0.9
                    ? theme.colors.statusDanger
                    : report.monthlyBudget.mtdCostUsd / report.monthlyBudget.budgetUsd >= 0.7
                      ? theme.colors.statusWarning
                      : theme.colors.accent
                }
                height={10}
              />
            ) : (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs }}>
                {t(locale, "可在插件设置中配置月度预算上限与预警阈值。", "Set a monthly USD budget in Plugin Settings to enable burn alerts.")}
              </Text>
            )}
            {forecast7dCost > 0 || forecast7dWork > 0 ? (
              <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xs }, TABULAR]}>
                {t(
                  locale,
                  `按近 14 天节奏预测未来 7 天：约 ${formatUsd(forecast7dCost)} · ${formatTokens(forecast7dWork)} Work`,
                  `Next 7d projection (14d pace): ~${formatUsd(forecast7dCost)} · ${formatTokens(forecast7dWork)} Work`,
                )}
              </Text>
            ) : null}
          </CardFrame>

          {/* Outlier / Anomaly Days */}
          <CardFrame
            theme={theme}
            title={t(locale, "异常波动日", "Outlier Days")}
            info={t(locale, "自动标出偏离周期均值 ±1.45σ 的高耗或低谷日期，点击可定位该日。", "Highlights days deviating >= 1.45σ from window average. Tap to inspect.")}
          >
            {report.anomalies.length === 0 ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs }}>
                {t(locale, "当前周期用量平稳，未检测到显著异常日。", "Usage pace is steady with no significant outlier days.")}
              </Text>
            ) : (
              <View style={{ gap: 6 }}>
                {report.anomalies.slice(0, 5).map((a) => (
                  <Pressable
                    key={a.date}
                    accessibilityRole="button"
                    onPress={() => onJumpDate?.(a.date)}
                    style={({ pressed }) => ({
                      flexDirection: "row",
                      justifyContent: "space-between",
                      alignItems: "center",
                      paddingVertical: 4,
                      borderBottomWidth: 1,
                      borderBottomColor: withAlpha(theme.colors.border, 0.4),
                      opacity: pressed ? 0.72 : 1,
                    })}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 0 }}>
                      <TagBadge
                        theme={theme}
                        label={a.direction === "high" ? `+${a.zScore}σ` : `${a.zScore}σ`}
                        color={a.direction === "high" ? theme.colors.statusDanger : theme.colors.statusSuccess}
                      />
                      <Text style={[{ color: theme.colors.foreground, fontSize: fs.xs, fontWeight: "600" }, TABULAR]}>
                        {a.date}
                      </Text>
                      <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs, flexShrink: 1 }}>
                        {shortModelName(a.topModel)}
                      </Text>
                    </View>
                    <Text style={[{ color: theme.colors.foreground, fontSize: fs.xs }, TABULAR]}>
                      {formatTokens(a.workTokens)} · {formatUsd(a.costUsd)} →
                    </Text>
                  </Pressable>
                ))}
              </View>
            )}
          </CardFrame>
        </View>
      </View>

      {/* Unified Paseo Quotas Strip (renders all normalized windows, 5h first -> daily -> weekly -> monthly) */}
      {activeQuotas.providers.length > 0 ? (
        <CardFrame
          theme={theme}
          title={t(locale, "模型剩余额度概览", "Remaining Quotas Overview")}
          subtitle={t(locale, "按短周期优先（5h → 日 → 周 → 月）统一排列", "Sorted shortest window first (5h → Daily → Weekly → Monthly)")}
          trailing={
            onOpenQuotas ? (
              <Pressable accessibilityRole="button" hitSlop={6} onPress={onOpenQuotas}>
                <Text style={{ color: theme.colors.accent, fontSize: fs.xs, fontWeight: "600" }}>
                  {t(locale, "管理与钉住 →", "Manage & Pin →")}
                </Text>
              </Pressable>
            ) : null
          }
        >
          <View style={{ gap: 8 }}>
            {activeQuotas.providers.flatMap((provider) => {
              if (provider.groups.length === 0) {
                if (provider.status !== "not_fetched") return [];
                return [
                  <View
                    key={`${provider.id}:not_fetched`}
                    style={{
                      backgroundColor: theme.colors.surface2,
                      borderRadius: 9,
                      padding: 10,
                      flexDirection: compact ? "column" : "row",
                      justifyContent: "space-between",
                      alignItems: compact ? "flex-start" : "center",
                      gap: 8,
                    }}
                  >
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Text numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: fs.xs, fontWeight: "700" }}>
                        {provider.displayName}
                      </Text>
                      <Text numberOfLines={2} style={{ color: theme.colors.foregroundMuted, fontSize: fs.xxs }}>
                        {t(
                          locale,
                          `尚未检查。${provider.displayName} 额度仅在你手动刷新时更新。`,
                          `Not checked yet. ${provider.displayName} usage updates only when you refresh it.`,
                        )}
                      </Text>
                    </View>
                    <QuotaProviderRefreshButton
                      provider={provider}
                      theme={theme}
                      locale={locale}
                      label={t(locale, "立即刷新", "Refresh")}
                    />
                  </View>,
                ];
              }
              return provider.groups.map((group) => (
                <View
                  key={`${provider.id}:${group.id}`}
                  style={{
                    backgroundColor: theme.colors.surface2,
                    borderRadius: 9,
                    padding: 10,
                    gap: 6,
                  }}
                >
                  <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                    <Text style={{ color: theme.colors.foreground, fontSize: fs.xs, fontWeight: "700" }}>
                      {normalizePoolLabel(group.displayTitle)}
                      {provider.planLabel ? ` (${provider.planLabel})` : ""}
                    </Text>
                  </View>
                  <View style={{ flexDirection: compact ? "column" : "row", flexWrap: "wrap", gap: 10 }}>
                    {group.windows.map((win) => {
                      const rem = win.remainingPct;
                      const level = quotaHeadroomLevel(rem, win.tone);
                      const barColor =
                        level === "danger"
                          ? theme.colors.statusDanger
                          : level === "warning"
                            ? theme.colors.statusWarning
                            : level === "ok"
                              ? theme.colors.statusSuccess
                              : theme.colors.foregroundMuted;
                      const slotLabel =
                        win.kind === "5h"
                          ? t(locale, "5h 剩余", "5h Left")
                          : win.kind === "weekly"
                            ? t(locale, "Weekly 剩余", "Weekly Left")
                            : win.label;
                      return (
                        <View key={win.id} style={{ flex: 1, minWidth: 160, gap: 4 }}>
                          <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 6 }}>
                            <Text numberOfLines={1} style={{ flex: 1, color: theme.colors.foregroundMuted, fontSize: fs.xxs }}>
                              {slotLabel} · {formatResetCountdown(win.resetsAt, locale)}
                            </Text>
                            <Text style={[{ color: barColor, fontSize: fs.xs, fontWeight: "700" }, TABULAR]}>
                              {rem != null ? `${rem.toFixed(1)}%` : "—"}
                            </Text>
                          </View>
                          <ProgressMeterBar
                            theme={theme}
                            ratio={(rem ?? 0) / 100}
                            paceRatio={win.paceRemainingPct != null ? win.paceRemainingPct / 100 : null}
                            color={barColor}
                            height={6}
                          />
                        </View>
                      );
                    })}
                  </View>
                </View>
              ));
            })}
          </View>
        </CardFrame>
      ) : null}
    </View>
  );
}
