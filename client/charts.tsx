import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useState, type ReactNode } from "react";
import { Pressable, ScrollView, Text, View, type TextStyle } from "react-native";
import { formatMs, formatPct, formatTokens, formatTps, t, type Locale } from "../shared/format";
import {
  badgeTextColor,
  blendHexOverSurface,
  pickContrastingTextColor,
  withAlpha,
} from "../shared/palette";

export type Theme = PluginTheme;

export function fontSizes(theme: Theme) {
  const sm = theme.fontSize?.sm ?? 12;
  return {
    xxs: Math.max(10, sm - 2),
    xs: Math.max(11, sm - 1),
    sm,
    base: theme.fontSize?.base ?? 14,
    lg: theme.fontSize?.lg ?? 16,
    xl: theme.fontSize?.xl ?? 20,
    xxl: theme.fontSize?.["2xl"] ?? 24,
  };
}

export const TABULAR: TextStyle = { fontVariant: ["tabular-nums"] };

/**
 * Self-contained accessible info toggle. For cards, prefer `CardFrame`'s built-in `info` prop,
 * which expands cleanly inline without absolute-position overflow or z-index clipping.
 */
export function InfoTip({ theme, text }: { theme: Theme; text: string }) {
  const [open, setOpen] = useState(false);
  const fs = fontSizes(theme);
  return (
    <View style={{ gap: 4 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={text}
        accessibilityState={{ expanded: open }}
        hitSlop={8}
        onPress={() => setOpen((v) => !v)}
        style={{ width: 18, height: 18, alignItems: "center", justifyContent: "center" }}
      >
        <Icon
          name="CircleHelp"
          size={14}
          color={open ? theme.colors.accent : theme.colors.foregroundMuted}
        />
      </Pressable>
      {open ? (
        <View
          style={{
            backgroundColor: theme.colors.surface2,
            borderColor: theme.colors.border,
            borderWidth: 1,
            borderRadius: 8,
            paddingHorizontal: 10,
            paddingVertical: 7,
          }}
        >
          <Text style={{ color: theme.colors.foreground, fontSize: fs.xs, lineHeight: 16 }}>
            {text}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

export function CardFrame({
  theme,
  title,
  subtitle,
  info,
  trailing,
  footer,
  highlight = false,
  fill = false,
  children,
}: {
  theme: Theme;
  title: string;
  subtitle?: string;
  info?: string;
  trailing?: ReactNode;
  footer?: string;
  highlight?: boolean;
  fill?: boolean;
  children: ReactNode;
}) {
  const fs = fontSizes(theme);
  const [infoOpen, setInfoOpen] = useState(false);
  return (
    <View
      style={{
        flex: fill ? 1 : undefined,
        minWidth: 0,
        backgroundColor: theme.colors.surface1,
        borderColor: highlight ? theme.colors.accent : theme.colors.border,
        borderWidth: 1,
        borderRadius: 12,
        padding: 14,
        gap: 10,
      }}
    >
      <View style={{ gap: 6 }}>
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Text
                numberOfLines={1}
                style={{
                  flexShrink: 1,
                  color: theme.colors.foreground,
                  fontSize: fs.base,
                  fontWeight: "600",
                }}
              >
                {title}
              </Text>
              {info ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={info}
                  accessibilityState={{ expanded: infoOpen }}
                  hitSlop={8}
                  onPress={() => setInfoOpen((v) => !v)}
                  style={{ width: 18, height: 18, alignItems: "center", justifyContent: "center" }}
                >
                  <Icon
                    name="CircleHelp"
                    size={14}
                    color={infoOpen ? theme.colors.accent : theme.colors.foregroundMuted}
                  />
                </Pressable>
              ) : null}
            </View>
            {subtitle ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs }}>{subtitle}</Text>
            ) : null}
          </View>
          {trailing}
        </View>
        {info && infoOpen ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => setInfoOpen(false)}
            style={{
              backgroundColor: withAlpha(theme.colors.accent, 0.08),
              borderColor: withAlpha(theme.colors.accent, 0.25),
              borderWidth: 1,
              borderRadius: 8,
              paddingHorizontal: 10,
              paddingVertical: 7,
            }}
          >
            <Text style={{ color: theme.colors.foreground, fontSize: fs.xs, lineHeight: 17 }}>
              {info}
            </Text>
          </Pressable>
        ) : null}
      </View>
      {children}
      {footer ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs, lineHeight: 15 }}>
          {footer}
        </Text>
      ) : null}
    </View>
  );
}

export function DeltaBadge({
  theme,
  current,
  previous,
  invert = false,
  locale,
}: {
  theme: Theme;
  current: number | null | undefined;
  previous: number | null | undefined;
  invert?: boolean;
  locale: Locale;
}) {
  const fs = fontSizes(theme);
  if (current == null || previous == null || !Number.isFinite(current) || !Number.isFinite(previous)) {
    return null;
  }
  if (current === 0 && previous === 0) return null;
  if (previous <= 0) {
    const fg = badgeTextColor(theme.colors.accent, theme);
    return (
      <View
        style={{
          paddingHorizontal: 6,
          paddingVertical: 2,
          borderRadius: 999,
          backgroundColor: withAlpha(theme.colors.accent, 0.14),
        }}
      >
        <Text style={{ color: fg, fontSize: fs.xs, fontWeight: "600" }}>
          {t(locale, "新增", "New")}
        </Text>
      </View>
    );
  }
  const delta = (current - previous) / previous;
  const up = delta >= 0;
  const good = invert ? !up : up;
  const rawColor =
    Math.abs(delta) < 0.005
      ? theme.colors.foregroundMuted
      : good
        ? theme.colors.statusSuccess
        : theme.colors.statusDanger;
  const textColor =
    rawColor === theme.colors.foregroundMuted ? rawColor : badgeTextColor(rawColor, theme);
  return (
    <View
      style={{
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 999,
        backgroundColor: withAlpha(rawColor, 0.14),
      }}
    >
      <Text style={[{ color: textColor, fontSize: fs.xs, fontWeight: "600" }, TABULAR]}>
        {up ? "↑" : "↓"}
        {Math.abs(delta * 100).toFixed(Math.abs(delta) >= 0.1 ? 0 : 1)}%
      </Text>
    </View>
  );
}

export function TagBadge({
  theme,
  label,
  color,
}: {
  theme: Theme;
  label: string;
  color?: string;
}) {
  const fs = fontSizes(theme);
  const c = color ?? theme.colors.foregroundMuted;
  const textC = color ? badgeTextColor(color, theme) : theme.colors.foregroundMuted;
  return (
    <View
      style={{
        paddingHorizontal: 7,
        paddingVertical: 2,
        borderRadius: 6,
        backgroundColor: withAlpha(c, 0.14),
        borderWidth: 1,
        borderColor: withAlpha(c, 0.25),
      }}
    >
      <Text numberOfLines={1} style={[{ color: textC, fontSize: fs.xs, fontWeight: "600" }, TABULAR]}>
        {label}
      </Text>
    </View>
  );
}

export function PillGroup<T extends string>({
  theme,
  options,
  value,
  onChange,
  compact = false,
}: {
  theme: Theme;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (next: T) => void;
  compact?: boolean;
}) {
  const fs = fontSizes(theme);
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <Pressable
            key={opt.value}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(opt.value)}
            style={({ pressed }) => ({
              paddingHorizontal: compact ? 8 : 10,
              paddingVertical: compact ? 4 : 5,
              borderRadius: 7,
              backgroundColor: active ? theme.colors.accent : theme.colors.surface2,
              borderWidth: 1,
              borderColor: active ? theme.colors.accent : theme.colors.border,
              opacity: pressed ? 0.8 : 1,
            })}
          >
            <Text
              style={{
                color: active ? theme.colors.accentForeground : theme.colors.foreground,
                fontSize: fs.xs,
                fontWeight: "600",
              }}
            >
              {opt.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Sparkline({
  values,
  color,
  height = 24,
}: {
  values: readonly number[];
  color: string;
  height?: number;
}) {
  if (values.length === 0) return null;
  const max = Math.max(1e-9, ...values);
  const step = Math.max(1, Math.ceil(values.length / 28));
  const sampled: number[] = [];
  for (let i = 0; i < values.length; i += step) sampled.push(values[i]!);
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 2, height }}>
      {sampled.map((v, idx) => {
        const ratio = Math.max(0.08, v / max);
        return (
          <View
            key={idx}
            style={{
              flex: 1,
              height: Math.max(2, Math.round(ratio * height)),
              borderRadius: 2,
              backgroundColor: v > 0 ? color : withAlpha(color, 0.16),
            }}
          />
        );
      })}
    </View>
  );
}

export interface StackedBarPoint {
  key: string;
  label: string;
  fullLabel: string;
  total: number;
  segments: { key: string; label: string; value: number; color: string }[];
  metaLine?: string;
}

export function InteractiveStackedBarChart({
  theme,
  points,
  legend,
  height = 170,
  valueFormatter,
  locale,
}: {
  theme: Theme;
  points: readonly StackedBarPoint[];
  legend?: readonly { key: string; label: string; color: string }[];
  height?: number;
  valueFormatter: (v: number) => string;
  locale: Locale;
}) {
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const fs = fontSizes(theme);
  const sig = `${points.length}:${points[0]?.key ?? ""}:${points[points.length - 1]?.key ?? ""}`;
  useEffect(() => {
    setSelectedIdx(null);
  }, [sig]);

  if (points.length === 0) {
    return (
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.sm, paddingVertical: 20 }}>
        {t(locale, "当前范围暂无数据", "No data in selected range")}
      </Text>
    );
  }
  const peak = Math.max(1e-9, ...points.map((p) => p.total));
  const selected = selectedIdx != null ? points[selectedIdx] ?? null : null;
  const denseScroll = points.length > 36;
  const barSlotW = denseScroll ? 18 : undefined;
  const labelStride = denseScroll ? 4 : Math.max(1, Math.ceil(points.length / 7));

  const barsAndLabels = (
    <View style={{ flex: denseScroll ? undefined : 1, gap: 6 }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "flex-end",
          height,
          gap: denseScroll ? 2 : points.length > 24 ? 2 : 3,
          borderBottomWidth: 1,
          borderBottomColor: theme.colors.border,
          paddingTop: 10,
        }}
      >
        {points.map((pt, idx) => {
          const barH = Math.max(pt.total > 0 ? 3 : 0, Math.round((pt.total / peak) * (height - 16)));
          const isSel = selectedIdx === idx;
          // Reverse segment visual stack so primary/largest segment sits anchored on the bottom baseline
          const stackedTopDown = [...pt.segments].reverse();
          return (
            <Pressable
              key={pt.key}
              accessibilityRole="button"
              accessibilityLabel={`${pt.fullLabel}: ${valueFormatter(pt.total)}`}
              onPress={() => setSelectedIdx(isSel ? null : idx)}
              style={{
                flex: denseScroll ? undefined : 1,
                width: barSlotW,
                height: "100%",
                justifyContent: "flex-end",
                alignItems: "center",
                backgroundColor: isSel ? withAlpha(theme.colors.accent, 0.14) : "transparent",
                borderRadius: 3,
              }}
            >
              <View
                style={{
                  width: "100%",
                  maxWidth: 28,
                  height: barH,
                  borderTopLeftRadius: 3,
                  borderTopRightRadius: 3,
                  overflow: "hidden",
                  justifyContent: "flex-end",
                }}
              >
                {stackedTopDown.map((seg) => {
                  if (seg.value <= 0 || pt.total <= 0) return null;
                  const segPct = `${(seg.value / pt.total) * 100}%` as `${number}%`;
                  return (
                    <View
                      key={seg.key}
                      style={{ width: "100%", height: segPct, backgroundColor: seg.color }}
                    />
                  );
                })}
              </View>
            </Pressable>
          );
        })}
      </View>

      <View style={{ flexDirection: "row", gap: denseScroll ? 2 : 0 }}>
        {points.map((pt, idx) => (
          <View
            key={pt.key}
            style={{
              flex: denseScroll ? undefined : 1,
              width: barSlotW,
              alignItems: "center",
            }}
          >
            {idx % labelStride === 0 || idx === points.length - 1 ? (
              <Text numberOfLines={1} style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xxs }, TABULAR]}>
                {pt.label}
              </Text>
            ) : null}
          </View>
        ))}
      </View>
    </View>
  );

  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "flex-start" }}>
        {/* Y-axis scale hint */}
        <View
          style={{
            width: 48,
            height,
            justifyContent: "space-between",
            paddingTop: 10,
            paddingRight: 6,
          }}
        >
          <Text numberOfLines={1} style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xxs, textAlign: "right" }, TABULAR]}>
            {valueFormatter(peak)}
          </Text>
          <Text numberOfLines={1} style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xxs, textAlign: "right" }, TABULAR]}>
            {valueFormatter(peak / 2)}
          </Text>
          <Text numberOfLines={1} style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xxs, textAlign: "right" }, TABULAR]}>
            0
          </Text>
        </View>

        {denseScroll ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flex: 1 }}>
            {barsAndLabels}
          </ScrollView>
        ) : (
          barsAndLabels
        )}
      </View>

      {/* Legend */}
      {legend && legend.length > 0 ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, paddingLeft: 48 }}>
          {legend.map((item) => (
            <View key={item.key} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              <View style={{ width: 8, height: 8, borderRadius: 2, backgroundColor: item.color }} />
              <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: fs.xxs }}>
                {item.label}
              </Text>
            </View>
          ))}
        </View>
      ) : null}

      {/* Selected bucket detail bar */}
      {selected ? (
        <View
          style={{
            backgroundColor: theme.colors.surface2,
            borderColor: theme.colors.border,
            borderWidth: 1,
            borderRadius: 8,
            padding: 10,
            gap: 6,
          }}
        >
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <Text style={[{ color: theme.colors.foreground, fontSize: fs.sm, fontWeight: "600" }, TABULAR]}>
              {selected.fullLabel} · {valueFormatter(selected.total)}
            </Text>
            <Pressable accessibilityRole="button" hitSlop={8} onPress={() => setSelectedIdx(null)}>
              <Icon name="X" size={14} color={theme.colors.foregroundMuted} />
            </Pressable>
          </View>
          {selected.metaLine ? (
            <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xs }, TABULAR]}>
              {selected.metaLine}
            </Text>
          ) : null}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
            {selected.segments
              .filter((s) => s.value > 0)
              .slice(0, 8)
              .map((s) => (
                <View key={s.key} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                  <View style={{ width: 8, height: 8, borderRadius: 2, backgroundColor: s.color }} />
                  <Text style={[{ color: theme.colors.foreground, fontSize: fs.xs }, TABULAR]}>
                    {s.label}: {valueFormatter(s.value)}
                  </Text>
                </View>
              ))}
          </View>
        </View>
      ) : null}
    </View>
  );
}

export interface LineSeries {
  id: string;
  label: string;
  color: string;
  values: (number | null)[];
}

export function LayeredAreaCurveChart({
  theme,
  labels,
  series,
  height = 150,
  valueFormatter,
  locale,
}: {
  theme: Theme;
  labels: readonly string[];
  series: readonly LineSeries[];
  height?: number;
  valueFormatter: (v: number) => string;
  locale: Locale;
}) {
  const fs = fontSizes(theme);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const sig = `${labels.length}:${labels[0] ?? ""}:${labels[labels.length - 1] ?? ""}`;
  useEffect(() => {
    setSelectedIdx(null);
  }, [sig]);

  const positiveVals = series.flatMap((s) => s.values.filter((v): v is number => v != null && v > 0));
  if (labels.length === 0 || positiveVals.length === 0) {
    return (
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.sm, paddingVertical: 16 }}>
        {t(locale, "暂无曲线样本", "No trend points available")}
      </Text>
    );
  }
  const peak = Math.max(1e-9, ...positiveVals);
  const stride = Math.max(1, Math.ceil(labels.length / 6));

  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", height, alignItems: "flex-end" }}>
        <View style={{ width: 48, height: "100%", justifyContent: "space-between", paddingRight: 6 }}>
          <Text numberOfLines={1} style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xxs, textAlign: "right" }, TABULAR]}>
            {valueFormatter(peak)}
          </Text>
          <Text numberOfLines={1} style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xxs, textAlign: "right" }, TABULAR]}>
            {valueFormatter(peak / 2)}
          </Text>
          <Text numberOfLines={1} style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xxs, textAlign: "right" }, TABULAR]}>
            0
          </Text>
        </View>

        <View
          style={{
            flex: 1,
            height: "100%",
            position: "relative",
            borderBottomWidth: 1,
            borderBottomColor: theme.colors.border,
          }}
        >
          {/* Midline gridline */}
          <View
            style={{
              position: "absolute",
              top: "50%",
              left: 0,
              right: 0,
              height: 1,
              backgroundColor: withAlpha(theme.colors.border, 0.5),
            }}
          />
          {series.map((s) => (
            <View
              key={s.id}
              pointerEvents="none"
              style={{
                position: "absolute",
                inset: 0,
                flexDirection: "row",
                alignItems: "flex-end",
              }}
            >
              {s.values.map((val, idx) => {
                if (val == null || val <= 0) {
                  return <View key={idx} style={{ flex: 1, height: 0 }} />;
                }
                const pct = Math.min(100, Math.max(2, (val / peak) * 100));
                return (
                  <View
                    key={idx}
                    style={{
                      flex: 1,
                      height: `${pct}%` as `${number}%`,
                      backgroundColor: withAlpha(s.color, series.length > 2 ? 0.08 : 0.13),
                      borderTopWidth: 2,
                      borderTopColor: s.color,
                    }}
                  />
                );
              })}
            </View>
          ))}

          {/* Interactive column hit layer */}
          <View
            style={{
              position: "absolute",
              inset: 0,
              flexDirection: "row",
            }}
          >
            {labels.map((lb, idx) => {
              const isSel = selectedIdx === idx;
              return (
                <Pressable
                  key={`${lb}-${idx}`}
                  accessibilityRole="button"
                  accessibilityLabel={lb}
                  onPress={() => setSelectedIdx(isSel ? null : idx)}
                  style={{
                    flex: 1,
                    height: "100%",
                    backgroundColor: isSel ? withAlpha(theme.colors.accent, 0.12) : "transparent",
                    borderRightWidth: isSel ? 1 : 0,
                    borderRightColor: isSel ? withAlpha(theme.colors.accent, 0.45) : "transparent",
                  }}
                />
              );
            })}
          </View>
        </View>
      </View>

      <View style={{ flexDirection: "row", paddingLeft: 48 }}>
        {labels.map((lb, idx) => (
          <View key={`${lb}-${idx}`} style={{ flex: 1, alignItems: "center" }}>
            {idx % stride === 0 || idx === labels.length - 1 ? (
              <Text numberOfLines={1} style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xxs }, TABULAR]}>
                {lb}
              </Text>
            ) : null}
          </View>
        ))}
      </View>

      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
        {series.map((s) => (
          <View key={s.id} style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
            <View style={{ width: 10, height: 3, borderRadius: 2, backgroundColor: s.color }} />
            <Text style={{ color: theme.colors.foreground, fontSize: fs.xs }}>{s.label}</Text>
          </View>
        ))}
      </View>

      {selectedIdx != null && selectedIdx < labels.length ? (
        <View
          style={{
            backgroundColor: theme.colors.surface2,
            borderColor: theme.colors.border,
            borderWidth: 1,
            borderRadius: 8,
            padding: 8,
            gap: 5,
          }}
        >
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <Text style={[{ color: theme.colors.foreground, fontSize: fs.xs, fontWeight: "700" }, TABULAR]}>
              {labels[selectedIdx]}
            </Text>
            <Pressable accessibilityRole="button" hitSlop={8} onPress={() => setSelectedIdx(null)}>
              <Icon name="X" size={13} color={theme.colors.foregroundMuted} />
            </Pressable>
          </View>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
            {series.map((s) => {
              const v = s.values[selectedIdx];
              return (
                <View key={s.id} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                  <View style={{ width: 7, height: 7, borderRadius: 2, backgroundColor: s.color }} />
                  <Text style={[{ color: theme.colors.foreground, fontSize: fs.xs }, TABULAR]}>
                    {s.label}: {v != null ? valueFormatter(v) : "—"}
                  </Text>
                </View>
              );
            })}
          </View>
        </View>
      ) : null}
    </View>
  );
}

export function ProgressMeterBar({
  theme,
  ratio,
  paceRatio,
  color,
  height = 8,
}: {
  theme: Theme;
  ratio: number;
  paceRatio?: number | null;
  color: string;
  height?: number;
}) {
  const clamped = Math.min(1, Math.max(0, ratio));
  const showPace = paceRatio != null && paceRatio > 0 && paceRatio < 1;
  return (
    <View style={{ position: "relative", paddingVertical: showPace ? 2 : 0 }}>
      <View
        style={{
          height,
          borderRadius: height / 2,
          backgroundColor: theme.colors.surface2,
          overflow: "hidden",
        }}
      >
        <View
          style={{
            width: `${clamped * 100}%` as `${number}%`,
            height: "100%",
            backgroundColor: color,
            borderRadius: height / 2,
          }}
        />
      </View>
      {showPace ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            left: `${paceRatio * 100}%` as `${number}%`,
            top: 0,
            bottom: 0,
            width: 4,
            marginLeft: -2,
            borderRadius: 2,
            backgroundColor: theme.colors.foreground,
            borderWidth: 1,
            borderColor: theme.colors.surface0,
          }}
        />
      ) : null}
    </View>
  );
}

export function DumbbellRangeRow({
  theme,
  label,
  sublabel,
  p50,
  p90,
  maxVal,
  tps,
  samples,
  exactCount,
  color,
  locale,
}: {
  theme: Theme;
  label: string;
  sublabel?: string;
  p50: number;
  p90: number;
  maxVal: number;
  tps: number | null;
  samples: number;
  exactCount: number;
  color: string;
  locale: Locale;
}) {
  const fs = fontSizes(theme);
  const scale = Math.max(1, maxVal);
  const leftPct = Math.min(95, (p50 / scale) * 100);
  const rightPct = Math.min(98, Math.max(leftPct + 1, (p90 / scale) * 100));

  return (
    <View style={{ gap: 4, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: withAlpha(theme.colors.border, 0.45) }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6 }}>
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />
          <Text numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: fs.sm, fontWeight: "600", flexShrink: 1 }}>
            {label}
          </Text>
          {sublabel ? <TagBadge theme={theme} label={sublabel} /> : null}
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={[{ color: theme.colors.foreground, fontSize: fs.xs, fontWeight: "600" }, TABULAR]}>
            P50 {formatMs(p50)} · P90 {formatMs(p90)}
          </Text>
          {tps != null ? <TagBadge theme={theme} label={formatTps(tps)} color={theme.colors.statusSuccess} /> : null}
        </View>
      </View>

      <View style={{ height: 14, justifyContent: "center", position: "relative" }}>
        <View style={{ height: 3, borderRadius: 2, backgroundColor: theme.colors.surface2 }} />
        <View
          style={{
            position: "absolute",
            left: `${leftPct}%` as `${number}%`,
            width: `${Math.max(1.5, rightPct - leftPct)}%` as `${number}%`,
            height: 5,
            borderRadius: 3,
            backgroundColor: withAlpha(color, 0.5),
          }}
        />
        <View
          style={{
            position: "absolute",
            left: `${leftPct}%` as `${number}%`,
            width: 9,
            height: 9,
            marginLeft: -4,
            borderRadius: 5,
            backgroundColor: color,
          }}
        />
        <View
          style={{
            position: "absolute",
            left: `${rightPct}%` as `${number}%`,
            width: 7,
            height: 7,
            marginLeft: -3,
            borderRadius: 2,
            backgroundColor: color,
            opacity: 0.75,
          }}
        />
      </View>

      <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xxs }, TABULAR]}>
        {t(locale, `样本 ${samples}（实时精确 ${exactCount}）`, `${samples} samples (${exactCount} exact live)`)}
      </Text>
    </View>
  );
}

export interface ScatterDot {
  id: string;
  x: number;
  y: number;
  size?: number;
  color: string;
  label: string;
  detail: string;
}

export function ScatterPlot({
  theme,
  dots,
  xLabel,
  yLabel,
  formatX,
  formatY,
  height = 175,
  locale,
}: {
  theme: Theme;
  dots: readonly ScatterDot[];
  xLabel: string;
  yLabel: string;
  formatX: (v: number) => string;
  formatY: (v: number) => string;
  height?: number;
  locale: Locale;
}) {
  const [selected, setSelected] = useState<ScatterDot | null>(null);
  const [sqrtScale, setSqrtScale] = useState(false);
  const fs = fontSizes(theme);

  const sig = `${dots.length}:${dots[0]?.id ?? ""}:${dots[dots.length - 1]?.id ?? ""}`;
  useEffect(() => {
    setSelected(null);
  }, [sig]);

  if (dots.length === 0) {
    return (
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.sm, paddingVertical: 16 }}>
        {t(locale, "暂无散点样本", "No scatter samples available")}
      </Text>
    );
  }
  const maxX = Math.max(1e-6, ...dots.map((d) => d.x));
  const maxY = Math.max(1e-6, ...dots.map((d) => d.y));
  const sortedY = [...dots.map((d) => d.y)].sort((a, b) => a - b);
  const medianY = sortedY[Math.floor(sortedY.length / 2)] ?? 0;
  const hasExtremeOutlier = dots.length >= 6 && medianY > 0 && maxY > medianY * 4;

  const project = (val: number, max: number) => {
    const r = Math.max(0, val / max);
    return sqrtScale ? Math.sqrt(r) : r;
  };

  return (
    <View style={{ gap: 8 }}>
      {hasExtremeOutlier ? (
        <View style={{ flexDirection: "row", justifyContent: "flex-end" }}>
          <Pressable
            accessibilityRole="button"
            onPress={() => setSqrtScale((v) => !v)}
            style={({ pressed }) => ({
              paddingHorizontal: 7,
              paddingVertical: 2,
              borderRadius: 6,
              backgroundColor: sqrtScale ? withAlpha(theme.colors.accent, 0.18) : theme.colors.surface2,
              borderWidth: 1,
              borderColor: sqrtScale ? theme.colors.accent : theme.colors.border,
              opacity: pressed ? 0.8 : 1,
            })}
          >
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xxs, fontWeight: "600" }}>
              {sqrtScale
                ? t(locale, "根号缩放（点击切回线性）", "Sqrt scale (tap for linear)")
                : t(locale, "存在离群点 · 切换根号缩放", "Outliers detected · Sqrt scale")}
            </Text>
          </Pressable>
        </View>
      ) : null}

      <View style={{ flexDirection: "row", height }}>
        <View style={{ width: 48, justifyContent: "space-between", paddingRight: 6 }}>
          <Text numberOfLines={1} style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xxs, textAlign: "right" }, TABULAR]}>
            {formatY(maxY)}
          </Text>
          <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: fs.xxs, textAlign: "right" }}>
            {yLabel}
          </Text>
          <Text numberOfLines={1} style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xxs, textAlign: "right" }, TABULAR]}>
            0
          </Text>
        </View>
        <View
          style={{
            flex: 1,
            height: "100%",
            position: "relative",
            backgroundColor: withAlpha(theme.colors.surface2, 0.45),
            borderRadius: 8,
            borderWidth: 1,
            borderColor: theme.colors.border,
            overflow: "hidden",
          }}
        >
          <View
            style={{
              position: "absolute",
              left: "50%",
              top: 0,
              bottom: 0,
              width: 1,
              backgroundColor: withAlpha(theme.colors.border, 0.5),
            }}
          />
          <View
            style={{
              position: "absolute",
              top: "50%",
              left: 0,
              right: 0,
              height: 1,
              backgroundColor: withAlpha(theme.colors.border, 0.5),
            }}
          />
          {dots.map((d) => {
            const left = Math.min(96, Math.max(2, project(d.x, maxX) * 94 + 2));
            const top = Math.min(94, Math.max(2, (1 - project(d.y, maxY)) * 90 + 3));
            const dia = d.size ?? 9;
            const isSel = selected?.id === d.id;
            return (
              <Pressable
                key={d.id}
                accessibilityRole="button"
                accessibilityLabel={d.label}
                onPress={() => setSelected(isSel ? null : d)}
                hitSlop={6}
                style={{
                  position: "absolute",
                  left: `${left}%` as `${number}%`,
                  top: `${top}%` as `${number}%`,
                  width: dia,
                  height: dia,
                  marginLeft: -dia / 2,
                  marginTop: -dia / 2,
                  borderRadius: dia / 2,
                  backgroundColor: withAlpha(d.color, isSel ? 1 : 0.78),
                  borderWidth: isSel ? 2 : 0,
                  borderColor: theme.colors.foreground,
                }}
              />
            );
          })}
        </View>
      </View>

      <View style={{ flexDirection: "row", justifyContent: "space-between", paddingLeft: 48 }}>
        <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xxs }, TABULAR]}>0</Text>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xxs }}>{xLabel}</Text>
        <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xxs }, TABULAR]}>{formatX(maxX)}</Text>
      </View>

      {selected ? (
        <View
          style={{
            backgroundColor: theme.colors.surface2,
            borderRadius: 8,
            padding: 8,
            borderWidth: 1,
            borderColor: theme.colors.border,
          }}
        >
          <Text style={{ color: theme.colors.foreground, fontSize: fs.xs, fontWeight: "600" }}>
            {selected.label}
          </Text>
          <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xs }, TABULAR]}>
            {selected.detail}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

export function MatrixHeatmap({
  theme,
  rows,
  cols,
  cells,
  color,
  formatVal,
  locale,
  compactCols = false,
}: {
  theme: Theme;
  rows: readonly string[];
  cols: readonly string[];
  cells: readonly { row: string; col: string; value: number }[];
  color: string;
  formatVal: (v: number) => string;
  locale: Locale;
  compactCols?: boolean;
}) {
  const fs = fontSizes(theme);
  if (rows.length === 0 || cols.length === 0) {
    return (
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.sm }}>
        {t(locale, "暂无交叉数据", "No matrix data")}
      </Text>
    );
  }
  const lookup = new Map<string, number>();
  let max = 1e-9;
  for (const c of cells) {
    lookup.set(`${c.row}\u0000${c.col}`, c.value);
    if (c.value > max) max = c.value;
  }

  const colW = compactCols ? 38 : 64;
  const rowLabelW = compactCols ? 76 : 108;

  return (
    <View style={{ gap: 6 }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={{ gap: 3 }}>
          <View style={{ flexDirection: "row", gap: 3, paddingLeft: rowLabelW + 4 }}>
            {cols.map((col) => (
              <View key={col} style={{ width: colW, alignItems: "center" }}>
                <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: fs.xxs }}>
                  {col}
                </Text>
              </View>
            ))}
          </View>
          {rows.map((row) => (
            <View key={row} style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
              <View style={{ width: rowLabelW, paddingRight: 4 }}>
                <Text numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: fs.xs }}>
                  {row}
                </Text>
              </View>
              {cols.map((col) => {
                const v = lookup.get(`${row}\u0000${col}`) ?? 0;
                const alpha = v > 0 ? 0.16 + 0.72 * (v / max) : 0;
                const cellBg =
                  v > 0
                    ? blendHexOverSurface(color, alpha, theme.colors.surface1)
                    : theme.colors.surface2;
                const cellFg =
                  v > 0
                    ? pickContrastingTextColor(cellBg, theme)
                    : theme.colors.foregroundMuted;
                return (
                  <View
                    key={col}
                    style={{
                      width: colW,
                      height: 24,
                      borderRadius: 4,
                      backgroundColor: cellBg,
                      alignItems: "center",
                      justifyContent: "center",
                      paddingHorizontal: 2,
                    }}
                  >
                    <Text
                      numberOfLines={1}
                      style={[
                        {
                          color: cellFg,
                          fontSize: fs.xxs,
                          fontWeight: v > max * 0.5 ? "600" : "400",
                        },
                        TABULAR,
                      ]}
                    >
                      {v > 0 ? formatVal(v) : "·"}
                    </Text>
                  </View>
                );
              })}
            </View>
          ))}
        </View>
      </ScrollView>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 4 }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xxs }}>
          {t(locale, "低", "Low")}
        </Text>
        {[0.18, 0.4, 0.64, 0.88].map((a) => (
          <View
            key={a}
            style={{
              width: 10,
              height: 10,
              borderRadius: 2,
              backgroundColor: blendHexOverSurface(color, a, theme.colors.surface1),
            }}
          />
        ))}
        <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xxs }, TABULAR]}>
          {t(locale, "高", "High")} ({formatVal(max)})
        </Text>
      </View>
    </View>
  );
}

export function YearCalendarHeatmap({
  theme,
  days,
  color,
  locale,
  onJumpDate,
}: {
  theme: Theme;
  days: readonly { date: string; workTokens: number; costUsd: number; requests: number }[];
  color: string;
  locale: Locale;
  onJumpDate?: (isoDate: string) => void;
}) {
  const [picked, setPicked] = useState<(typeof days)[number] | null>(null);
  const fs = fontSizes(theme);
  const max = Math.max(1, ...days.map((d) => d.workTokens));

  // Align weeks cleanly to Mon (0) .. Sun (6) by padding leading empty slots before the first day
  type CalSlot = (typeof days)[number] | null;
  const padded: CalSlot[] = [];
  if (days.length > 0) {
    const firstDt = new Date(`${days[0]!.date}T12:00:00`);
    const leadingBlanks = Number.isFinite(firstDt.getTime()) ? (firstDt.getDay() + 6) % 7 : 0;
    for (let i = 0; i < leadingBlanks; i += 1) padded.push(null);
    for (const d of days) padded.push(d);
    while (padded.length % 7 !== 0) padded.push(null);
  }
  const weeks: CalSlot[][] = [];
  for (let i = 0; i < padded.length; i += 7) {
    weeks.push(padded.slice(i, i + 7));
  }

  const monthLabels = weeks.map((wk, idx) => {
    const firstValid = wk.find((c) => c != null);
    if (!firstValid) return "";
    const ym = firstValid.date.slice(0, 7);
    const prevWk = idx > 0 ? weeks[idx - 1] : null;
    const prevFirst = prevWk?.find((c) => c != null);
    if (!prevFirst || prevFirst.date.slice(0, 7) !== ym) {
      return firstValid.date.slice(5, 7);
    }
    return "";
  });

  const dayRows = locale === "zh" ? ["一", "", "三", "", "五", "", "日"] : ["M", "", "W", "", "F", "", "S"];

  return (
    <View style={{ gap: 8 }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={{ gap: 3 }}>
          {/* Month ticks */}
          <View style={{ flexDirection: "row", gap: 3, paddingLeft: 18 }}>
            {monthLabels.map((m, idx) => (
              <View key={idx} style={{ width: 11, alignItems: "flex-start" }}>
                {m ? (
                  <Text style={[{ color: theme.colors.foregroundMuted, fontSize: 9 }, TABULAR]}>
                    {m}
                  </Text>
                ) : null}
              </View>
            ))}
          </View>
          <View style={{ flexDirection: "row", gap: 4 }}>
            {/* Weekday labels */}
            <View style={{ width: 14, gap: 3 }}>
              {dayRows.map((lb, idx) => (
                <View key={idx} style={{ height: 11, justifyContent: "center" }}>
                  {lb ? (
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: 9 }}>{lb}</Text>
                  ) : null}
                </View>
              ))}
            </View>
            <View style={{ flexDirection: "row", gap: 3 }}>
              {weeks.map((wk, wi) => (
                <View key={wi} style={{ gap: 3 }}>
                  {wk.map((d, di) => {
                    if (!d) {
                      return <View key={`blank-${wi}-${di}`} style={{ width: 11, height: 11 }} />;
                    }
                    const ratio = d.workTokens / max;
                    const bg =
                      d.workTokens <= 0
                        ? theme.colors.surface2
                        : blendHexOverSurface(
                            color,
                            0.22 + Math.min(0.78, Math.sqrt(ratio) * 0.78),
                            theme.colors.surface1,
                          );
                    return (
                      <Pressable
                        key={d.date}
                        accessibilityRole="button"
                        accessibilityLabel={`${d.date}: ${formatTokens(d.workTokens)}`}
                        onPress={() => setPicked(d)}
                        style={{
                          width: 11,
                          height: 11,
                          borderRadius: 2,
                          backgroundColor: bg,
                          borderWidth: picked?.date === d.date ? 1.5 : 0,
                          borderColor: theme.colors.foreground,
                        }}
                      />
                    );
                  })}
                </View>
              ))}
            </View>
          </View>
        </View>
      </ScrollView>
      {picked ? (
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xs, flex: 1 }, TABULAR]}>
            {picked.date} · {formatTokens(picked.workTokens)} {t(locale, "有效 Token", "work tokens")} ·{" "}
            {picked.requests} {t(locale, "次请求", "reqs")} · ${picked.costUsd.toFixed(2)}
          </Text>
          {onJumpDate && picked.requests > 0 ? (
            <Pressable accessibilityRole="button" hitSlop={6} onPress={() => onJumpDate(picked.date)}>
              <Text style={{ color: theme.colors.accent, fontSize: fs.xs, fontWeight: "600" }}>
                {t(locale, "查看当日 →", "Inspect day →")}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs }}>
          {t(locale, "点按任意日期方格查看当日明细", "Tap any cell to inspect daily totals")}
        </Text>
      )}
    </View>
  );
}

export function TimeBreakdownBar({
  theme,
  segments,
  locale,
}: {
  theme: Theme;
  segments: readonly { label: string; ms: number; color: string }[];
  locale: Locale;
}) {
  const fs = fontSizes(theme);
  const valid = segments.filter((s) => s.ms > 0);
  const total = valid.reduce((s, x) => s + x.ms, 0);
  if (total <= 0) {
    return (
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs }}>
        {t(locale, "暂无耗时拆解样本", "No timing breakdown available")}
      </Text>
    );
  }
  return (
    <View style={{ gap: 6 }}>
      <View
        style={{
          height: 10,
          borderRadius: 5,
          overflow: "hidden",
          flexDirection: "row",
          backgroundColor: theme.colors.surface2,
        }}
      >
        {valid.map((s) => (
          <View
            key={s.label}
            style={{
              width: `${(s.ms / total) * 100}%` as `${number}%`,
              height: "100%",
              backgroundColor: s.color,
            }}
          />
        ))}
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
        {valid.map((s) => (
          <View key={s.label} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <View style={{ width: 8, height: 8, borderRadius: 2, backgroundColor: s.color }} />
            <Text style={[{ color: theme.colors.foreground, fontSize: fs.xs }, TABULAR]}>
              {s.label}: {formatMs(s.ms)} ({formatPct(s.ms / total, 0)})
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}
