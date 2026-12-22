import { useMemo, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import type { DashboardReport, MetricLens, ModelRow } from "../../shared/contracts";
import {
  formatMs,
  formatPct,
  formatProviderLabel,
  formatTokens,
  formatTps,
  formatUsd,
  shortModelName,
  t,
  type Locale,
} from "../../shared/format";
import { stableSeriesColor, withAlpha } from "../../shared/palette";
import {
  CardFrame,
  fontSizes,
  LayeredAreaCurveChart,
  MatrixHeatmap,
  PillGroup,
  ScatterPlot,
  Sparkline,
  TABULAR,
  TagBadge,
  type Theme,
} from "../charts";

type SortCol = "work" | "total" | "cost" | "requests" | "cacheHit" | "ttft" | "tps";

function metricFmt(metric: MetricLens): (v: number) => string {
  if (metric === "cost") return (v) => formatUsd(v);
  if (metric === "requests") return (v) => `${Math.round(v)}`;
  return formatTokens;
}

export function ModelsView({
  theme,
  locale,
  compact,
  report,
  metric,
  onFocusTask,
}: {
  theme: Theme;
  locale: Locale;
  compact: boolean;
  report: DashboardReport;
  metric: MetricLens;
  onFocusTask?: (taskTitle: string, workspaceId?: string | null) => void;
}) {
  const fs = fontSizes(theme);
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<SortCol>("work");
  const [expandedModel, setExpandedModel] = useState<string | null>(null);
  const [compareModels, setCompareModels] = useState<string[]>(() =>
    report.models.slice(0, 3).map((m) => m.model),
  );

  const sortedModels = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = report.models.filter(
      (m) => !q || m.model.toLowerCase().includes(q) || m.providers.join(" ").toLowerCase().includes(q),
    );
    return [...list].sort((a, b) => {
      switch (sortBy) {
        case "total":
          return b.totalTokens - a.totalTokens;
        case "cost":
          return b.costUsd - a.costUsd;
        case "requests":
          return b.requests - a.requests;
        case "cacheHit":
          return b.cacheHitRate - a.cacheHitRate;
        case "ttft":
          return (a.p50TtftMs ?? 999_999) - (b.p50TtftMs ?? 999_999);
        case "tps":
          return (b.avgTps ?? -1) - (a.avgTps ?? -1);
        case "work":
        default:
          return b.workTokens - a.workTokens;
      }
    });
  }, [report.models, search, sortBy]);

  const activeCompare = useMemo(() => {
    const valid = compareModels.filter((m) => report.models.some((r) => r.model === m));
    return valid.length > 0 ? valid.slice(0, 4) : report.models.slice(0, 3).map((m) => m.model);
  }, [compareModels, report.models]);

  const toggleCompare = (model: string) => {
    setCompareModels((prev) => {
      const validPrev = prev.filter((m) => report.models.some((r) => r.model === m));
      const base = validPrev.length > 0 ? validPrev : activeCompare;
      if (base.includes(model)) {
        // Keep at least 1 selected so deselecting the last chip doesn't abruptly re-select 3 models
        if (base.length <= 1) return base;
        return base.filter((x) => x !== model);
      }
      if (base.length >= 4) return [...base.slice(1), model];
      return [...base, model];
    });
  };

  const compareSeries = useMemo(() => {
    return activeCompare.map((m) => ({
      id: m,
      label: shortModelName(m),
      color: stableSeriesColor(theme, m),
      values: report.series.map((b) =>
        metric === "cost"
          ? b.byModelCost[m] ?? 0
          : metric === "total"
            ? b.byModel[m] ?? 0
            : metric === "cached"
              ? b.byModelCached[m] ?? 0
              : metric === "requests"
                ? b.byModelReqs[m] ?? 0
                : b.byModelWork[m] ?? 0,
      ),
    }));
  }, [activeCompare, report.series, metric, theme]);

  // Strictly plot models with valid TPS samples (never mix token counts onto the TPS Y-axis!)
  const efficiencyDots = useMemo(() => {
    return report.models
      .filter((m) => m.requests >= 1 && m.avgTps != null && m.avgTps > 0)
      .slice(0, 20)
      .map((m) => ({
        id: m.model,
        x: m.requests > 0 ? m.costUsd / m.requests : 0,
        y: m.avgTps!,
        size: Math.min(20, Math.max(8, Math.round(Math.log10(Math.max(10, m.workTokens)) * 2.6))),
        color: stableSeriesColor(theme, m.model),
        label: m.model,
        detail: `${t(locale, "单次成本", "Cost/req")} ${formatUsd(m.requests > 0 ? m.costUsd / m.requests : 0)} · TPS ${formatTps(m.avgTps)} · TTFT ${formatMs(m.p50TtftMs)} · ${formatTokens(m.workTokens)}`,
      }));
  }, [report.models, theme, locale]);

  const pmRows = useMemo(
    () => [...new Set(report.providerModelMatrix.map((c) => formatProviderLabel(c.row)))],
    [report.providerModelMatrix],
  );
  const pmCols = useMemo(
    () => [...new Set(report.providerModelMatrix.map((c) => c.col))].map(shortModelName),
    [report.providerModelMatrix],
  );
  const pmCells = useMemo(
    () =>
      report.providerModelMatrix.map((c) => ({
        row: formatProviderLabel(c.row),
        col: shortModelName(c.col),
        value: c.value,
      })),
    [report.providerModelMatrix],
  );

  const prjRows = useMemo(
    () => [...new Set(report.projectModelMatrix.map((c) => c.row))],
    [report.projectModelMatrix],
  );
  const prjCols = useMemo(
    () => [...new Set(report.projectModelMatrix.map((c) => c.col))].map(shortModelName),
    [report.projectModelMatrix],
  );
  const prjCells = useMemo(
    () =>
      report.projectModelMatrix.map((c) => ({
        row: c.row,
        col: shortModelName(c.col),
        value: c.value,
      })),
    [report.projectModelMatrix],
  );

  return (
    <View style={{ gap: 12 }}>
      {/* Multi-Model Overlay Trend Comparison */}
      <CardFrame
        theme={theme}
        title={t(locale, "多模型趋势对比（最多选 4 个）", "Multi-Model Trend Comparison (up to 4)")}
        subtitle={t(locale, "点击模型标签勾选对比，点击曲线列可查看当期数值", "Tap model chips to compare; tap the chart to inspect values")}
      >
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {report.models.slice(0, 12).map((m) => {
            const on = activeCompare.includes(m.model);
            const c = stableSeriesColor(theme, m.model);
            return (
              <Pressable
                key={m.model}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                onPress={() => toggleCompare(m.model)}
                style={({ pressed }) => ({
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                  paddingHorizontal: 8,
                  paddingVertical: 4,
                  borderRadius: 7,
                  backgroundColor: on ? withAlpha(c, 0.2) : theme.colors.surface2,
                  borderWidth: 1,
                  borderColor: on ? c : theme.colors.border,
                  opacity: pressed ? 0.8 : 1,
                })}
              >
                <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: c }} />
                <Text style={{ color: theme.colors.foreground, fontSize: fs.xs, fontWeight: on ? "600" : "400" }}>
                  {shortModelName(m.model)}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <LayeredAreaCurveChart
          theme={theme}
          labels={report.series.map((b) => b.label)}
          series={compareSeries}
          valueFormatter={metricFmt(metric)}
          locale={locale}
        />
      </CardFrame>

      {/* Complete Per-Model Date-Range Detail Table */}
      <CardFrame
        theme={theme}
        title={t(locale, `指定范围模型明细总表 (${sortedModels.length})`, `Per-Model Breakdown (${sortedModels.length})`)}
        subtitle={t(locale, "点击任意模型行展开走势与 Top 消耗任务", "Tap any model row to expand its trend & top tasks")}
        trailing={
          <PillGroup
            theme={theme}
            compact
            value={sortBy}
            onChange={setSortBy}
            options={[
              { value: "work", label: "Work" },
              { value: "total", label: "Total" },
              { value: "cost", label: t(locale, "费用", "Cost") },
              { value: "cacheHit", label: t(locale, "命中率", "Cache") },
              { value: "ttft", label: "TTFT" },
              { value: "tps", label: "TPS" },
              { value: "requests", label: t(locale, "请求", "Reqs") },
            ]}
          />
        }
      >
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder={t(locale, "搜索模型名或 Provider…", "Search model or provider…")}
          placeholderTextColor={theme.colors.foregroundMuted}
          style={{
            backgroundColor: theme.colors.surface0,
            color: theme.colors.foreground,
            borderColor: theme.colors.border,
            borderWidth: 1,
            borderRadius: 8,
            paddingHorizontal: 10,
            paddingVertical: 7,
            fontSize: fs.sm,
          }}
        />

        {sortedModels.length === 0 ? (
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.sm }}>
            {t(locale, "无匹配模型", "No matching models")}
          </Text>
        ) : (
          <View style={{ gap: 6 }}>
            {sortedModels.map((m) => (
              <ModelTableRow
                key={m.model}
                theme={theme}
                locale={locale}
                compact={compact}
                row={m}
                metric={metric}
                color={stableSeriesColor(theme, m.model)}
                expanded={expandedModel === m.model}
                onToggle={() => setExpandedModel(expandedModel === m.model ? null : m.model)}
                onFocusTask={onFocusTask}
              />
            ))}
          </View>
        )}
      </CardFrame>

      {/* Matrices & Efficiency Quadrant */}
      <View style={{ flexDirection: compact ? "column" : "row", gap: 10 }}>
        <CardFrame
          theme={theme}
          fill={!compact}
          title={t(locale, "模型效能象限 (单次成本 vs 生成速度)", "Model Efficiency Quadrant (Cost/Req vs TPS)")}
          info={t(locale, "仅包含具备有效 TPS 样本的模型；越靠左上表示越便宜且越快，气泡面积代表 Work Token 总量。", "Plots models with measured TPS only; top-left is faster & cheaper, bubble size = work tokens.")}
        >
          {efficiencyDots.length === 0 ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs, paddingVertical: 14 }}>
              {t(locale, "当前范围暂无具备有效 TPS 样本的模型。", "No models with measured output TPS in this range yet.")}
            </Text>
          ) : (
            <ScatterPlot
              theme={theme}
              dots={efficiencyDots}
              xLabel={t(locale, "单次平均成本 ($)", "Avg Cost / Req ($)")}
              yLabel="TPS"
              formatX={(v) => formatUsd(v)}
              formatY={(v) => `${Math.round(v)}`}
              locale={locale}
            />
          )}
        </CardFrame>

        <CardFrame
          theme={theme}
          fill={!compact}
          title={t(locale, "工具 × 模型 交叉热力矩阵", "Provider × Model Matrix")}
        >
          <MatrixHeatmap
            theme={theme}
            rows={pmRows}
            cols={pmCols}
            cells={pmCells}
            color={theme.colors.accent}
            formatVal={formatTokens}
            locale={locale}
          />
        </CardFrame>
      </View>

      {prjRows.length > 0 ? (
        <CardFrame
          theme={theme}
          title={t(locale, "项目 × 模型 用量矩阵", "Project × Model Matrix")}
        >
          <MatrixHeatmap
            theme={theme}
            rows={prjRows}
            cols={prjCols}
            cells={prjCells}
            color={stableSeriesColor(theme, "matrix:project")}
            formatVal={formatTokens}
            locale={locale}
          />
        </CardFrame>
      ) : null}
    </View>
  );
}

function ModelTableRow({
  theme,
  locale,
  compact,
  row,
  metric,
  color,
  expanded,
  onToggle,
  onFocusTask,
}: {
  theme: Theme;
  locale: Locale;
  compact: boolean;
  row: ModelRow;
  metric: MetricLens;
  color: string;
  expanded: boolean;
  onToggle: () => void;
  onFocusTask?: (taskTitle: string, workspaceId?: string | null) => void;
}) {
  const fs = fontSizes(theme);
  const costBadge =
    row.costSource === "reported"
      ? t(locale, "实报", "Reported")
      : row.costSource === "unpriced"
        ? t(locale, "未定价", "Unpriced")
        : row.costSource === "mixed"
          ? t(locale, "混合", "Mixed")
          : t(locale, "估算", "Est");
  const showCostSpark = metric === "cost";

  return (
    <View
      style={{
        backgroundColor: theme.colors.surface2,
        borderColor: expanded ? color : theme.colors.border,
        borderWidth: 1,
        borderRadius: 9,
        padding: 10,
        gap: 8,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={onToggle}
        style={({ pressed }) => ({ gap: 6, opacity: pressed ? 0.85 : 1 })}
      >
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 0 }}>
            <View style={{ width: 9, height: 9, borderRadius: 4, backgroundColor: color }} />
            <Text numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: fs.sm, fontWeight: "700", flexShrink: 1 }}>
              {expanded ? "▾ " : "▸ "}
              {row.model}
            </Text>
            <TagBadge theme={theme} label={row.providers.map(formatProviderLabel).join(" / ")} />
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <TagBadge
              theme={theme}
              label={`${formatUsd(row.costUsd, row.costSource === "unpriced")} · ${costBadge}`}
              color={row.costSource === "unpriced" ? theme.colors.statusWarning : theme.colors.accent}
            />
          </View>
        </View>

        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: compact ? 8 : 14 }}>
          <MetricMini theme={theme} label="Work" value={formatTokens(row.workTokens)} />
          <MetricMini theme={theme} label="Total" value={formatTokens(row.totalTokens)} />
          <MetricMini theme={theme} label={t(locale, "新入/出", "In/Out")} value={`${formatTokens(row.input)} / ${formatTokens(row.output)}`} />
          <MetricMini theme={theme} label={t(locale, "缓存读/写", "CR/CW")} value={`${formatTokens(row.cacheRead)} / ${formatTokens(row.cacheWrite)}`} />
          <MetricMini theme={theme} label={t(locale, "命中率", "Cache")} value={formatPct(row.cacheHitRate)} />
          <MetricMini theme={theme} label="P50 TTFT" value={formatMs(row.p50TtftMs)} />
          <MetricMini theme={theme} label="TPS" value={formatTps(row.avgTps)} />
          <MetricMini theme={theme} label={t(locale, "请求", "Reqs")} value={`${row.requests}`} />
        </View>
      </Pressable>

      {expanded ? (
        <View style={{ borderTopWidth: 1, borderTopColor: theme.colors.border, paddingTop: 8, gap: 8 }}>
          <View style={{ gap: 4 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs }}>
              {showCostSpark
                ? t(locale, "当前范围走势 (预估费用 USD)", "Selected range trend (Est. Cost USD)")
                : t(locale, "当前范围走势 (有效 Work Token)", "Selected range trend (Work tokens)")}
            </Text>
            <Sparkline
              values={showCostSpark ? row.sparklineCost : row.sparklineWork}
              color={color}
              height={36}
            />
          </View>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
            <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xs }, TABULAR]}>
              {t(locale, "思考 Token", "Reasoning")}: {formatTokens(row.reasoning)}
            </Text>
            <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xs }, TABULAR]}>
              {t(locale, "单次均量", "Avg/Req")}: {formatTokens(row.avgTokensPerReq)}
            </Text>
            <Text style={[{ color: theme.colors.statusSuccess, fontSize: fs.xs }, TABULAR]}>
              {t(locale, "缓存省钱", "Cache saved")}: {formatUsd(row.cacheSavingsUsd)}
            </Text>
            <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xs }, TABULAR]}>
              P90 TTFT: {formatMs(row.p90TtftMs)}
            </Text>
          </View>
          {row.topTasks.length > 0 ? (
            <View style={{ gap: 4 }}>
              <Text style={{ color: theme.colors.foreground, fontSize: fs.xs, fontWeight: "600" }}>
                {t(locale, "该模型主要消耗任务 Top 5", "Top 5 Tasks for this model")}
              </Text>
              {row.topTasks.map((tk) => {
                const wsId = tk.id.startsWith("ext:") ? null : tk.id;
                return (
                  <Pressable
                    key={tk.id}
                    accessibilityRole="button"
                    disabled={!onFocusTask}
                    onPress={() => onFocusTask?.(tk.title, wsId)}
                    style={({ pressed }) => ({
                      flexDirection: "row",
                      justifyContent: "space-between",
                      gap: 8,
                      paddingVertical: 2,
                      opacity: pressed ? 0.72 : 1,
                    })}
                  >
                    <Text numberOfLines={1} style={{ flex: 1, color: theme.colors.foregroundMuted, fontSize: fs.xs }}>
                      • {tk.title}
                    </Text>
                    <Text style={[{ color: theme.colors.foreground, fontSize: fs.xs }, TABULAR]}>
                      {formatTokens(tk.workTokens)} · {formatUsd(tk.costUsd)}
                      {onFocusTask ? " →" : ""}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function MetricMini({ theme, label, value }: { theme: Theme; label: string; value: string }) {
  const fs = fontSizes(theme);
  return (
    <View style={{ gap: 1 }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xxs }}>{label}</Text>
      <Text style={[{ color: theme.colors.foreground, fontSize: fs.xs, fontWeight: "600" }, TABULAR]}>
        {value}
      </Text>
    </View>
  );
}
