import { copyText, useToast } from "@getpaseo/plugin/client/ui";
import { useMemo } from "react";
import { Pressable, Text, View } from "react-native";
import type { DashboardQuery, DashboardReport } from "../../shared/contracts";
import {
  formatDateTimeShort,
  formatTokens,
  formatUsd,
  t,
  type Locale,
} from "../../shared/format";
import { withAlpha } from "../../shared/palette";
import {
  CardFrame,
  fontSizes,
  MatrixHeatmap,
  TABULAR,
  TagBadge,
  YearCalendarHeatmap,
  type Theme,
} from "../charts";
import { useExportMutation } from "../hooks";

const WEEKDAYS_ZH = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
const WEEKDAYS_EN = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function RhythmView({
  theme,
  locale,
  compact,
  report,
  query,
  onJumpDate,
}: {
  theme: Theme;
  locale: Locale;
  compact: boolean;
  report: DashboardReport;
  query: DashboardQuery;
  onJumpDate?: (isoDate: string) => void;
}) {
  const fs = fontSizes(theme);
  const toast = useToast();
  const exportMut = useExportMutation();

  const weekdayLabels = locale === "zh" ? WEEKDAYS_ZH : WEEKDAYS_EN;
  const hourCols = useMemo(() => Array.from({ length: 24 }, (_, h) => String(h).padStart(2, "0")), []);
  const punchCells = useMemo(() => {
    const out: { row: string; col: string; value: number }[] = [];
    for (let d = 0; d < 7; d += 1) {
      for (let h = 0; h < 24; h += 1) {
        out.push({
          row: weekdayLabels[d]!,
          col: hourCols[h]!,
          value: report.punchcard7x24[d * 24 + h] ?? 0,
        });
      }
    }
    return out;
  }, [report.punchcard7x24, weekdayLabels, hourCols]);

  const handleExport = async (format: "csv" | "json" | "markdown") => {
    try {
      const res = await exportMut.mutateAsync({ format, query });
      await copyText(res.content);
      const kb = Math.max(1, Math.round(res.content.length / 1024));
      toast.show(
        t(
          locale,
          `已复制 ${res.filename} 到剪贴板（约 ${kb} KB）`,
          `Copied ${res.filename} to clipboard (~${kb} KB)`,
        ),
        { variant: "success" },
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <View style={{ gap: 12 }}>
      {/* Streaks + 5h Billing Block Burn */}
      <View style={{ flexDirection: compact ? "column" : "row", gap: 10 }}>
        <CardFrame theme={theme} fill={!compact} title={t(locale, "活跃节奏与连续打卡", "Activity & Streaks")}>
          <View style={{ flexDirection: "row", gap: 16 }}>
            <View>
              <Text style={[{ color: theme.colors.foreground, fontSize: fs.xxl, fontWeight: "700" }, TABULAR]}>
                {report.streakDays}d
              </Text>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs }}>
                {t(locale, "当前连续活跃", "Current streak")}
              </Text>
            </View>
            <View>
              <Text style={[{ color: theme.colors.foreground, fontSize: fs.xxl, fontWeight: "700" }, TABULAR]}>
                {report.longestStreakDays}d
              </Text>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs }}>
                {t(locale, "历史最长连续", "Longest streak")}
              </Text>
            </View>
            <View>
              <Text style={[{ color: theme.colors.foreground, fontSize: fs.xxl, fontWeight: "700" }, TABULAR]}>
                {report.activeDays}d
              </Text>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs }}>
                {t(locale, "本周期活跃天", "Active days in range")}
              </Text>
            </View>
          </View>
        </CardFrame>

        <CardFrame
          theme={theme}
          fill={!compact}
          title={t(locale, "近 5 小时滚动计费块燃尽速度", "Rolling 5-Hour Billing Block Burn")}
          subtitle={t(locale, "始终按当前实时 5 小时窗口统计（不受上方日期范围影响）", "Always tracks the live trailing 5-hour window")}
          info={t(
            locale,
            "实时评估近 5 小时窗口的有效消耗速率（tok/min 与 $/h，至少按 15 分钟窗口平滑避免单次尖刺）。",
            "Tracks active burn velocity across the latest 5-hour block (smoothed over >=15m to avoid single-call spikes).",
          )}
        >
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 14 }}>
            <View>
              <Text style={[{ color: theme.colors.foreground, fontSize: fs.xl, fontWeight: "700" }, TABULAR]}>
                {formatTokens(report.billingBlock5h.tokensPerMin)}/min
              </Text>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs }}>
                {t(locale, "有效燃烧速率", "Work burn rate")}
              </Text>
            </View>
            <View>
              <Text style={[{ color: theme.colors.accent, fontSize: fs.xl, fontWeight: "700" }, TABULAR]}>
                {formatUsd(report.billingBlock5h.usdPerHour)}/h
              </Text>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs }}>
                {t(locale, "小时费用速率", "Hourly spend pace")}
              </Text>
            </View>
            <View>
              <Text style={[{ color: theme.colors.foreground, fontSize: fs.xl, fontWeight: "700" }, TABULAR]}>
                {formatTokens(report.billingBlock5h.workTokens)}
              </Text>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs }}>
                {t(locale, `近 5h 累计 (${report.billingBlock5h.requests} 轮)`, `5h total (${report.billingBlock5h.requests} reqs)`)}
              </Text>
            </View>
          </View>
        </CardFrame>
      </View>

      {/* 365-Day Calendar Heatmap (Mon-Sun aligned + clickable jump) */}
      <CardFrame theme={theme} title={t(locale, "365 天年度活动热力日历", "365-Day Activity Calendar")}>
        <YearCalendarHeatmap
          theme={theme}
          days={report.calendar365}
          color={theme.colors.accent}
          locale={locale}
          onJumpDate={onJumpDate}
        />
      </CardFrame>

      {/* 7 × 24 Punchcard (compact 24h columns + WCAG contrast) */}
      <CardFrame theme={theme} title={t(locale, "星期 × 24 小时使用时段打卡图", "Weekday × 24h Usage Punchcard")}>
        <MatrixHeatmap
          theme={theme}
          rows={weekdayLabels}
          cols={hourCols}
          cells={punchCells}
          color={theme.colors.accent}
          formatVal={formatTokens}
          locale={locale}
          compactCols
        />
      </CardFrame>

      {/* Data Export */}
      <CardFrame
        theme={theme}
        title={t(locale, "周期报告导出", "Export Filtered Report")}
        subtitle={t(locale, "按当前日期与模型筛选条件导出并复制到剪贴板", "Exports current date & model scope to clipboard")}
      >
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {(
            [
              { fmt: "markdown", label: t(locale, "复制 Markdown 周报", "Copy Markdown Report") },
              { fmt: "csv", label: t(locale, "复制模型明细 CSV", "Copy Models CSV") },
              { fmt: "json", label: t(locale, "复制完整 JSON 快照", "Copy Full JSON") },
            ] as const
          ).map((btn) => (
            <Pressable
              key={btn.fmt}
              accessibilityRole="button"
              disabled={exportMut.isPending}
              onPress={() => void handleExport(btn.fmt)}
              style={({ pressed }) => ({
                paddingHorizontal: 12,
                paddingVertical: 8,
                borderRadius: 8,
                backgroundColor: theme.colors.surface2,
                borderWidth: 1,
                borderColor: theme.colors.border,
                opacity: exportMut.isPending ? 0.6 : pressed ? 0.78 : 1,
              })}
            >
              <Text style={{ color: theme.colors.foreground, fontSize: fs.xs, fontWeight: "600" }}>
                {exportMut.isPending ? t(locale, "导出中…", "Exporting…") : btn.label}
              </Text>
            </Pressable>
          ))}
        </View>
      </CardFrame>

      {/* Data Sources Coverage & Explicit Scan Errors */}
      <CardFrame
        theme={theme}
        title={t(locale, "本地数据源覆盖与扫描健康", "Data Sources Coverage & Scan Health")}
        subtitle={t(locale, "所有扫描异常均显式暴露路径，不静默丢弃数据", "Any unreadable or capped files are listed explicitly")}
      >
        <View style={{ gap: 6 }}>
          {report.sources.map((src) => (
            <View
              key={src.provider}
              style={{
                backgroundColor: theme.colors.surface2,
                borderRadius: 8,
                padding: 9,
                gap: 4,
                borderWidth: 1,
                borderColor:
                  src.errors.length > 0
                    ? withAlpha(theme.colors.statusWarning, 0.5)
                    : theme.colors.border,
              }}
            >
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Text style={{ color: theme.colors.foreground, fontSize: fs.xs, fontWeight: "700" }}>
                    {src.label}
                  </Text>
                  <TagBadge
                    theme={theme}
                    label={src.enabled ? t(locale, "已启用", "Enabled") : t(locale, "已停用", "Off")}
                    color={src.enabled ? theme.colors.statusSuccess : theme.colors.foregroundMuted}
                  />
                </View>
                <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xs }, TABULAR]}>
                  {src.filesScanned} {t(locale, "文件", "files")} · {src.recordsStored} {t(locale, "条归档", "records")}
                  {src.lastScanAt ? ` · ${formatDateTimeShort(src.lastScanAt)}` : ""}
                </Text>
              </View>
              {src.errors.map((err, idx) => (
                <Text key={idx} style={{ color: theme.colors.statusWarning, fontSize: fs.xxs }}>
                  ⚠ {err.source}: {err.message}
                </Text>
              ))}
            </View>
          ))}
        </View>
      </CardFrame>
    </View>
  );
}
