import { useMemo } from "react";
import { Pressable, Text, View } from "react-native";
import type { DashboardReport, SpeedSampleFilter } from "../../shared/contracts";
import {
  formatDateTimeShort,
  formatFidelityLabel,
  formatMs,
  formatPct,
  formatProviderLabel,
  formatTokens,
  formatTps,
  shortModelName,
  t,
  type Locale,
} from "../../shared/format";
import { stableSeriesColor, withAlpha } from "../../shared/palette";
import {
  CardFrame,
  DeltaBadge,
  DumbbellRangeRow,
  fontSizes,
  LayeredAreaCurveChart,
  MatrixHeatmap,
  PillGroup,
  ScatterPlot,
  TABULAR,
  TagBadge,
  TimeBreakdownBar,
  type Theme,
} from "../charts";

export function SpeedView({
  theme,
  locale,
  compact,
  report,
  speedFilter,
  onChangeSpeedFilter,
  onOpenAgent,
  onOpenWorkspace,
}: {
  theme: Theme;
  locale: Locale;
  compact: boolean;
  report: DashboardReport;
  speedFilter: SpeedSampleFilter;
  onChangeSpeedFilter: (next: SpeedSampleFilter) => void;
  onOpenAgent?: (agentId: string) => void;
  onOpenWorkspace?: (workspaceId: string) => void;
}) {
  const fs = fontSizes(theme);
  const maxP90 = useMemo(
    () => Math.max(500, ...report.speedByModel.map((r) => r.p90TtftMs ?? r.p50TtftMs ?? 0)),
    [report.speedByModel],
  );

  const scatterDots = useMemo(
    () =>
      report.contextVsTtft.map((pt) => ({
        id: pt.id,
        x: pt.contextTokens,
        y: pt.ttftMs,
        size: pt.fidelity === "exact" ? 10 : 7,
        color: stableSeriesColor(theme, pt.model),
        label: `${pt.model} (${formatFidelityLabel(pt.fidelity, locale)})`,
        detail: `${t(locale, "上下文", "Context")} ${formatTokens(pt.contextTokens)} · TTFT ${formatMs(pt.ttftMs)} · TPS ${formatTps(pt.tps)} · ${t(locale, "命中", "Hit")} ${formatPct(pt.cacheHitRate, 0)} · ${pt.taskTitle}`,
      })),
    [report.contextVsTtft, theme, locale],
  );

  const heatRows = useMemo(
    () => [...new Set(report.hourlyTtftHeatmap.map((c) => c.row))].map(shortModelName),
    [report.hourlyTtftHeatmap],
  );
  const heatCols = useMemo(
    () => Array.from({ length: 24 }, (_, h) => String(h).padStart(2, "0")),
    [],
  );
  const heatCells = useMemo(
    () => report.hourlyTtftHeatmap.map((c) => ({ row: shortModelName(c.row), col: c.col, value: c.value })),
    [report.hourlyTtftHeatmap],
  );

  const rankedModels = report.speedByModel.filter((r) => r.p50TtftMs != null);

  return (
    <View style={{ gap: 12 }}>
      {/* Data Fidelity Banner + Filter */}
      <View
        style={{
          backgroundColor: theme.colors.surface1,
          borderColor: theme.colors.border,
          borderWidth: 1,
          borderRadius: 10,
          padding: 10,
          flexDirection: compact ? "column" : "row",
          justifyContent: "space-between",
          alignItems: compact ? "flex-start" : "center",
          gap: 8,
        }}
      >
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6, flex: 1 }}>
          <TagBadge
            theme={theme}
            label={t(locale, `实时精确 ${report.speed.exactSampleCount}`, `Exact Live ${report.speed.exactSampleCount}`)}
            color={theme.colors.statusSuccess}
          />
          <TagBadge
            theme={theme}
            label={t(locale, `历史推算 ${report.speed.estimatedSampleCount}`, `Historical Est ${report.speed.estimatedSampleCount}`)}
            color={theme.colors.accent}
          />
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs }}>
            {t(
              locale,
              "实时流式监听精确记录 TTFT / TTFAT / 工具耗时；历史日志仅在具备首块时间戳时估算 TTFT。",
              "Live streaming measures exact ms TTFT/TTFAT/tools; historical logs estimate TTFT only when first-chunk timestamps exist.",
            )}
          </Text>
        </View>
        <PillGroup
          theme={theme}
          compact
          value={speedFilter}
          onChange={onChangeSpeedFilter}
          options={[
            { value: "all", label: t(locale, "全部样本", "All Samples") },
            { value: "exact", label: t(locale, "仅实时精确", "Exact Only") },
          ]}
        />
      </View>

      {/* KPI Speed Cards */}
      <View style={{ flexDirection: compact ? "column" : "row", gap: 10 }}>
        <CardFrame
          theme={theme}
          fill={!compact}
          title={t(locale, "首字延迟 TTFT (P50 / P90)", "TTFT (P50 / P90)")}
          trailing={
            <DeltaBadge
              theme={theme}
              current={report.speed.p50TtftMs}
              previous={report.previousSpeed.p50TtftMs}
              invert
              locale={locale}
            />
          }
        >
          <Text style={[{ color: theme.colors.foreground, fontSize: fs.xxl, fontWeight: "700" }, TABULAR]}>
            {formatMs(report.speed.p50TtftMs)}
          </Text>
          <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xs }, TABULAR]}>
            P90 {formatMs(report.speed.p90TtftMs)} · P99 {formatMs(report.speed.p99TtftMs)}
          </Text>
        </CardFrame>

        <CardFrame
          theme={theme}
          fill={!compact}
          title={t(locale, "首正文延迟 TTFAT", "First Answer TTFAT")}
          info={t(
            locale,
            "针对思考/推理模型，测量从发起提问到出现第一个正文（非思考）字符的时间。",
            "For reasoning models, measures prompt start to first non-thinking answer token.",
          )}
        >
          <Text style={[{ color: theme.colors.foreground, fontSize: fs.xxl, fontWeight: "700" }, TABULAR]}>
            {formatMs(report.speed.p50TtfatMs)}
          </Text>
          <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xs }, TABULAR]}>
            P90 {formatMs(report.speed.p90TtfatMs)} · {t(locale, "最快", "Min")} {formatMs(report.speed.minTtftMs)}
          </Text>
        </CardFrame>

        <CardFrame
          theme={theme}
          fill={!compact}
          title={t(locale, "净生成吞吐 (Output TPS)", "Net Output TPS")}
          trailing={
            <DeltaBadge
              theme={theme}
              current={report.speed.avgTps}
              previous={report.previousSpeed.avgTps}
              locale={locale}
            />
          }
        >
          <Text style={[{ color: theme.colors.foreground, fontSize: fs.xxl, fontWeight: "700" }, TABULAR]}>
            {formatTps(report.speed.avgTps)}
          </Text>
          <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xs }, TABULAR]}>
            P50 {formatTps(report.speed.p50Tps)} · P90 {formatTps(report.speed.p90Tps)}
          </Text>
        </CardFrame>
      </View>

      {/* Turn Time Allocation Breakdown */}
      <CardFrame
        theme={theme}
        title={t(locale, "单回合平均时间分配", "Average Turn Time Breakdown")}
        subtitle={
          report.speed.avgTurnDurationMs != null
            ? t(locale, `平均单回合总时长 ${formatMs(report.speed.avgTurnDurationMs)}`, `Avg total turn duration ${formatMs(report.speed.avgTurnDurationMs)}`)
            : undefined
        }
      >
        <TimeBreakdownBar
          theme={theme}
          locale={locale}
          segments={[
            { label: "TTFT", ms: report.speed.p50TtftMs ?? 0, color: stableSeriesColor(theme, "phase:ttft") },
            { label: t(locale, "思考推理", "Thinking"), ms: report.speed.avgThinkingDurationMs ?? 0, color: stableSeriesColor(theme, "phase:thinking") },
            { label: t(locale, "正文输出", "Answer"), ms: report.speed.avgAnswerDurationMs ?? 0, color: theme.colors.statusSuccess },
            { label: t(locale, "工具执行", "Tools"), ms: report.speed.avgToolDurationMs ?? 0, color: theme.colors.statusWarning },
          ]}
        />
      </CardFrame>

      {/* Model × Thinking Level TTFT Dumbbell Ranking */}
      <CardFrame
        theme={theme}
        title={t(
          locale,
          `各模型首字速度排行 [P50 ——— P90]${rankedModels.length > 15 ? ` (前 15 / ${rankedModels.length})` : ""}`,
          `Model TTFT Ranking [P50 ——— P90]${rankedModels.length > 15 ? ` (Top 15 / ${rankedModels.length})` : ""}`,
        )}
        subtitle={t(locale, "按模型 × 思考档位分组，越靠左首字越快，右侧展示平均输出速度 TPS", "Grouped by model × thinking level; further left is faster")}
      >
        {rankedModels.length === 0 ? (
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.sm }}>
            {t(locale, "所选口径下暂无 TTFT 样本（可切换为“全部样本”或发起新对话采集实时流式 TTFT）", "No TTFT samples under current filter. Switch to All Samples or run a live turn.")}
          </Text>
        ) : (
          <View>
            {rankedModels.slice(0, 15).map((r) => (
              <DumbbellRangeRow
                key={r.key}
                theme={theme}
                locale={locale}
                label={r.model}
                sublabel={
                  r.thinkingLevel
                    ? `${formatProviderLabel(r.provider)} · ${r.thinkingLevel}`
                    : formatProviderLabel(r.provider)
                }
                p50={r.p50TtftMs ?? 0}
                p90={r.p90TtftMs ?? r.p50TtftMs ?? 0}
                maxVal={maxP90}
                tps={r.avgTps}
                samples={r.sampleCount}
                exactCount={r.exactCount}
                color={stableSeriesColor(theme, r.model)}
              />
            ))}
          </View>
        )}
      </CardFrame>

      {/* TTFT Trend & Context vs TTFT Scatter */}
      <View style={{ flexDirection: compact ? "column" : "row", gap: 10 }}>
        <CardFrame
          theme={theme}
          fill={!compact}
          title={t(locale, "首字延迟 TTFT 趋势", "TTFT Trend Over Time")}
        >
          <LayeredAreaCurveChart
            theme={theme}
            labels={report.series.map((b) => b.label)}
            series={[
              {
                id: "ttft",
                label: "P50 TTFT",
                color: theme.colors.accent,
                values: report.series.map((b) => b.p50TtftMs),
              },
            ]}
            valueFormatter={(v) => formatMs(v)}
            locale={locale}
          />
        </CardFrame>

        <CardFrame
          theme={theme}
          fill={!compact}
          title={t(locale, "上下文体积 vs 首字延迟 TTFT", "Context Size vs TTFT")}
          info={t(locale, "大点为实时精确样本，小点为历史推算；点击散点可看具体模型与任务。", "Large dots = exact live; small dots = historical estimate. Tap any dot.")}
        >
          <ScatterPlot
            theme={theme}
            dots={scatterDots}
            xLabel={t(locale, "上下文 Token", "Context Tokens")}
            yLabel="TTFT"
            formatX={formatTokens}
            formatY={(v) => formatMs(v)}
            locale={locale}
          />
        </CardFrame>
      </View>

      {/* 24h Congestion Heatmap (compact 24h columns + WCAG contrast) */}
      {heatRows.length > 0 ? (
        <CardFrame
          theme={theme}
          title={t(locale, "24 小时模型首字延迟拥堵热图", "24h Model TTFT Congestion Heatmap")}
        >
          <MatrixHeatmap
            theme={theme}
            rows={heatRows}
            cols={heatCols}
            cells={heatCells}
            color={theme.colors.statusWarning}
            formatVal={(v) => formatMs(v)}
            locale={locale}
            compactCols
          />
        </CardFrame>
      ) : null}

      {/* Top Slow Turns Inspector */}
      <CardFrame
        theme={theme}
        title={t(
          locale,
          `慢响应回合排查榜 (前 ${Math.min(15, report.slowTurns.length)} / ${report.slowTurns.length})`,
          `Slowest Turns Inspector (Top ${Math.min(15, report.slowTurns.length)} / ${report.slowTurns.length})`,
        )}
      >
        {report.slowTurns.length === 0 ? (
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.sm }}>
            {t(locale, "暂无慢响应记录", "No slow turn records")}
          </Text>
        ) : (
          <View style={{ gap: 6 }}>
            {report.slowTurns.slice(0, 15).map((st) => (
              <View
                key={st.id}
                style={{
                  backgroundColor: theme.colors.surface2,
                  borderRadius: 8,
                  padding: 9,
                  gap: 4,
                  borderWidth: 1,
                  borderColor: withAlpha(theme.colors.border, 0.7),
                }}
              >
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 0 }}>
                    <TagBadge theme={theme} label={formatMs(st.ttftMs)} color={theme.colors.statusDanger} />
                    <TagBadge
                      theme={theme}
                      label={formatFidelityLabel(st.fidelity, locale)}
                      color={st.fidelity === "exact" ? theme.colors.statusSuccess : theme.colors.foregroundMuted}
                    />
                    <Text numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: fs.xs, fontWeight: "600", flexShrink: 1 }}>
                      {shortModelName(st.model)} · {st.taskTitle}
                    </Text>
                  </View>
                  {st.agentId && onOpenAgent ? (
                    <Pressable accessibilityRole="button" hitSlop={6} onPress={() => onOpenAgent(st.agentId!)}>
                      <Text style={{ color: theme.colors.accent, fontSize: fs.xs, fontWeight: "600" }}>
                        {t(locale, "打开 Agent →", "Open →")}
                      </Text>
                    </Pressable>
                  ) : st.workspaceId && onOpenWorkspace ? (
                    <Pressable accessibilityRole="button" hitSlop={6} onPress={() => onOpenWorkspace(st.workspaceId!)}>
                      <Text style={{ color: theme.colors.accent, fontSize: fs.xs, fontWeight: "600" }}>
                        {t(locale, "进入任务 →", "Workspace →")}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
                <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xxs }, TABULAR]}>
                  {formatDateTimeShort(st.ts)} · {t(locale, "上下文", "Ctx")} {formatTokens(st.contextTokens)} · {t(locale, "命中", "Hit")} {formatPct(st.cacheHitRate, 0)} · {formatTps(st.tps)}
                  {st.promptPreview ? ` · “${st.promptPreview}”` : ""}
                </Text>
              </View>
            ))}
          </View>
        )}
      </CardFrame>
    </View>
  );
}
