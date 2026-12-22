import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import type { DatePreset, Granularity, MetricLens } from "../shared/contracts";
import {
  formatDateIso,
  formatProviderLabel,
  parseFlexibleDateMs,
  shortModelName,
  t,
  type Locale,
} from "../shared/format";
import { fontSizes, PillGroup, TABULAR, type Theme } from "./charts";

const PRESETS: { value: DatePreset; zh: string; en: string }[] = [
  { value: "1h", zh: "近1h", en: "1h" },
  { value: "today", zh: "今日", en: "Today" },
  { value: "24h", zh: "24h", en: "24h" },
  { value: "7d", zh: "7天", en: "7d" },
  { value: "30d", zh: "30天", en: "30d" },
  { value: "month", zh: "本月", en: "MTD" },
  { value: "12w", zh: "12周", en: "12w" },
  { value: "12m", zh: "12月", en: "12m" },
  { value: "all", zh: "全部", en: "All" },
];

const DAY_MS = 86_400_000;

export function GlobalFilterBar({
  theme,
  locale,
  compact,
  range,
  fromMs,
  toMs,
  granularity,
  metric,
  selectedProviders,
  selectedModels,
  selectedProjectId,
  availableProviders,
  availableModels,
  availableProjects,
  onChangeRange,
  onChangeGranularity,
  onChangeMetric,
  onToggleProvider,
  onToggleModel,
  onSelectProject,
  onClearFilters,
}: {
  theme: Theme;
  locale: Locale;
  compact: boolean;
  range: DatePreset;
  fromMs?: number;
  toMs?: number;
  granularity: Granularity;
  metric: MetricLens;
  selectedProviders: readonly string[];
  selectedModels: readonly string[];
  selectedProjectId?: string;
  availableProviders: readonly string[];
  availableModels: readonly string[];
  availableProjects: readonly { id: string; name: string }[];
  onChangeRange: (range: DatePreset, customFrom?: number, customTo?: number) => void;
  onChangeGranularity: (g: Granularity) => void;
  onChangeMetric: (m: MetricLens) => void;
  onToggleProvider: (p: string) => void;
  onToggleModel: (m: string) => void;
  onSelectProject: (projectId?: string) => void;
  onClearFilters: () => void;
}) {
  const fs = fontSizes(theme);
  const [customOpen, setCustomOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [showAllModels, setShowAllModels] = useState(false);
  const [modelFilterQuery, setModelFilterQuery] = useState("");
  const [startStr, setStartStr] = useState(() =>
    formatDateIso(fromMs ?? Date.now() - 7 * DAY_MS),
  );
  const [endStr, setEndStr] = useState(() => formatDateIso(toMs ?? Date.now()));
  const [dateErr, setDateErr] = useState<string | null>(null);

  // Keep custom date inputs in sync when fromMs/toMs are updated externally (e.g. jump from outlier day)
  useEffect(() => {
    if (range === "custom" && typeof fromMs === "number" && typeof toMs === "number") {
      setStartStr(formatDateIso(fromMs));
      setEndStr(formatDateIso(toMs));
      setDateErr(null);
    }
  }, [range, fromMs, toMs]);

  const applyCustom = () => {
    const s = parseFlexibleDateMs(startStr, false);
    const e = parseFlexibleDateMs(endStr, true);
    if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) {
      setDateErr(
        t(
          locale,
          "请输入有效起止日期（如 2026-12-01）且结束不早于开始",
          "Enter valid dates (e.g. 2026-12-01) with end >= start",
        ),
      );
      return;
    }
    setDateErr(null);
    onChangeRange("custom", s, e);
    setCustomOpen(false);
  };

  const applyQuickCustom = (kind: "yesterday" | "last_week" | "last_month") => {
    const now = new Date();
    let s: Date;
    let e: Date;
    if (kind === "yesterday") {
      s = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 0, 0, 0, 0);
      e = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 23, 59, 59, 999);
    } else if (kind === "last_week") {
      const dayOfWeek = (now.getDay() + 6) % 7; // Mon=0
      const thisMon = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dayOfWeek, 0, 0, 0, 0);
      s = new Date(thisMon.getTime() - 7 * DAY_MS);
      e = new Date(thisMon.getTime() - 1);
    } else {
      s = new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0, 0);
      e = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
    }
    setStartStr(formatDateIso(s.getTime()));
    setEndStr(formatDateIso(e.getTime()));
    setDateErr(null);
    onChangeRange("custom", s.getTime(), e.getTime());
    setCustomOpen(false);
  };

  const shiftCustomRange = (direction: -1 | 1) => {
    if (range !== "custom" || typeof fromMs !== "number" || typeof toMs !== "number") return;
    const span = Math.max(DAY_MS, toMs - fromMs + 1);
    const nextFrom = fromMs + direction * span;
    const nextTo = toMs + direction * span;
    onChangeRange("custom", nextFrom, nextTo);
  };

  const activeFilterCount =
    selectedProviders.length + selectedModels.length + (selectedProjectId ? 1 : 0);

  const filteredModels = modelFilterQuery.trim()
    ? availableModels.filter((m) => m.toLowerCase().includes(modelFilterQuery.trim().toLowerCase()))
    : availableModels;
  const visibleModels = showAllModels || modelFilterQuery.trim()
    ? filteredModels
    : filteredModels.slice(0, 18);

  return (
    <View
      style={{
        backgroundColor: theme.colors.surface1,
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: 12,
        padding: compact ? 10 : 12,
        gap: 10,
      }}
    >
      {/* Row 1: Date range presets + Custom date button + Metric Lens */}
      <View
        style={{
          flexDirection: compact ? "column" : "row",
          justifyContent: "space-between",
          alignItems: compact ? "stretch" : "center",
          gap: 8,
        }}
      >
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 4 }}>
          {PRESETS.map((p) => {
            const active = range === p.value;
            return (
              <Pressable
                key={p.value}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  setCustomOpen(false);
                  onChangeRange(p.value);
                }}
                style={({ pressed }) => ({
                  paddingHorizontal: 8,
                  paddingVertical: 4,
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
                  {locale === "zh" ? p.zh : p.en}
                </Text>
              </Pressable>
            );
          })}

          {range === "custom" && fromMs && toMs ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t(locale, "前一周期", "Previous period")}
              onPress={() => shiftCustomRange(-1)}
              style={({ pressed }) => ({
                paddingHorizontal: 6,
                paddingVertical: 4,
                borderRadius: 7,
                backgroundColor: theme.colors.surface2,
                borderWidth: 1,
                borderColor: theme.colors.border,
                opacity: pressed ? 0.75 : 1,
              })}
            >
              <Icon name="ChevronLeft" size={12} color={theme.colors.foreground} />
            </Pressable>
          ) : null}

          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: customOpen }}
            onPress={() => setCustomOpen((v) => !v)}
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
              paddingHorizontal: 8,
              paddingVertical: 4,
              borderRadius: 7,
              backgroundColor:
                range === "custom" || customOpen ? theme.colors.accent : theme.colors.surface2,
              borderWidth: 1,
              borderColor:
                range === "custom" || customOpen ? theme.colors.accent : theme.colors.border,
              opacity: pressed ? 0.8 : 1,
            })}
          >
            <Icon
              name="CalendarRange"
              size={12}
              color={
                range === "custom" || customOpen
                  ? theme.colors.accentForeground
                  : theme.colors.foreground
              }
            />
            <Text
              style={[
                {
                  color:
                    range === "custom" || customOpen
                      ? theme.colors.accentForeground
                      : theme.colors.foreground,
                  fontSize: fs.xs,
                  fontWeight: "600",
                },
                TABULAR,
              ]}
            >
              {range === "custom" && fromMs && toMs
                ? `${formatDateIso(fromMs)} → ${formatDateIso(toMs)}`
                : t(locale, "指定日期", "Custom dates")}
            </Text>
          </Pressable>

          {range === "custom" && fromMs && toMs ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t(locale, "后一周期", "Next period")}
              onPress={() => shiftCustomRange(1)}
              style={({ pressed }) => ({
                paddingHorizontal: 6,
                paddingVertical: 4,
                borderRadius: 7,
                backgroundColor: theme.colors.surface2,
                borderWidth: 1,
                borderColor: theme.colors.border,
                opacity: pressed ? 0.75 : 1,
              })}
            >
              <Icon name="ChevronRight" size={12} color={theme.colors.foreground} />
            </Pressable>
          ) : null}
        </View>

        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
          <PillGroup
            theme={theme}
            compact
            value={metric}
            onChange={onChangeMetric}
            options={[
              { value: "work", label: t(locale, "有效 Work", "Work") },
              { value: "total", label: t(locale, "总计 Total", "Total") },
              { value: "cached", label: t(locale, "缓存 Cached", "Cached") },
              { value: "cost", label: t(locale, "费用 Cost", "Cost") },
              { value: "requests", label: t(locale, "请求 Reqs", "Reqs") },
            ]}
          />

          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: filterOpen }}
            onPress={() => setFilterOpen((v) => !v)}
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
              paddingHorizontal: 8,
              paddingVertical: 4,
              borderRadius: 7,
              backgroundColor:
                activeFilterCount > 0 || filterOpen ? theme.colors.accent : theme.colors.surface2,
              borderWidth: 1,
              borderColor:
                activeFilterCount > 0 || filterOpen ? theme.colors.accent : theme.colors.border,
              opacity: pressed ? 0.8 : 1,
            })}
          >
            <Icon
              name="SlidersHorizontal"
              size={12}
              color={
                activeFilterCount > 0 || filterOpen
                  ? theme.colors.accentForeground
                  : theme.colors.foreground
              }
            />
            <Text
              style={{
                color:
                  activeFilterCount > 0 || filterOpen
                    ? theme.colors.accentForeground
                    : theme.colors.foreground,
                fontSize: fs.xs,
                fontWeight: "600",
              }}
            >
              {t(locale, "筛选", "Filter")}
              {activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}
            </Text>
          </Pressable>
        </View>
      </View>

      {/* Collapsible custom date picker */}
      {customOpen ? (
        <View
          style={{
            backgroundColor: theme.colors.surface2,
            borderRadius: 8,
            padding: 10,
            gap: 8,
            borderWidth: 1,
            borderColor: theme.colors.border,
          }}
        >
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs }}>
              {t(locale, "快捷选择：", "Quick pick:")}
            </Text>
            {(
              [
                { k: "yesterday", zh: "昨天", en: "Yesterday" },
                { k: "last_week", zh: "上周", en: "Last Week" },
                { k: "last_month", zh: "上月", en: "Last Month" },
              ] as const
            ).map((q) => (
              <Pressable
                key={q.k}
                accessibilityRole="button"
                onPress={() => applyQuickCustom(q.k)}
                style={({ pressed }) => ({
                  paddingHorizontal: 8,
                  paddingVertical: 3,
                  borderRadius: 6,
                  backgroundColor: theme.colors.surface0,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  opacity: pressed ? 0.75 : 1,
                })}
              >
                <Text style={{ color: theme.colors.foreground, fontSize: fs.xs }}>
                  {locale === "zh" ? q.zh : q.en}
                </Text>
              </Pressable>
            ))}
          </View>

          <View style={{ flexDirection: compact ? "column" : "row", alignItems: "center", gap: 8 }}>
            <View style={{ flex: 1, width: compact ? "100%" : undefined, gap: 4 }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs }}>
                {t(locale, "开始日期 (YYYY-MM-DD)", "Start date (YYYY-MM-DD)")}
              </Text>
              <TextInput
                value={startStr}
                onChangeText={setStartStr}
                placeholder="2026-12-01"
                placeholderTextColor={theme.colors.foregroundMuted}
                style={[
                  {
                    backgroundColor: theme.colors.surface0,
                    color: theme.colors.foreground,
                    borderColor: theme.colors.border,
                    borderWidth: 1,
                    borderRadius: 6,
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                    fontSize: fs.sm,
                  },
                  TABULAR,
                ]}
              />
            </View>
            <View style={{ flex: 1, width: compact ? "100%" : undefined, gap: 4 }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs }}>
                {t(locale, "结束日期 (YYYY-MM-DD)", "End date (YYYY-MM-DD)")}
              </Text>
              <TextInput
                value={endStr}
                onChangeText={setEndStr}
                placeholder="2026-12-21"
                placeholderTextColor={theme.colors.foregroundMuted}
                style={[
                  {
                    backgroundColor: theme.colors.surface0,
                    color: theme.colors.foreground,
                    borderColor: theme.colors.border,
                    borderWidth: 1,
                    borderRadius: 6,
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                    fontSize: fs.sm,
                  },
                  TABULAR,
                ]}
              />
            </View>
            <Pressable
              accessibilityRole="button"
              onPress={applyCustom}
              style={({ pressed }) => ({
                paddingHorizontal: 14,
                paddingVertical: 8,
                borderRadius: 7,
                backgroundColor: theme.colors.accent,
                marginTop: compact ? 4 : 16,
                opacity: pressed ? 0.85 : 1,
              })}
            >
              <Text style={{ color: theme.colors.accentForeground, fontSize: fs.sm, fontWeight: "600" }}>
                {t(locale, "应用范围", "Apply")}
              </Text>
            </Pressable>
          </View>
          {dateErr ? (
            <Text style={{ color: theme.colors.statusDanger, fontSize: fs.xs }}>{dateErr}</Text>
          ) : null}
        </View>
      ) : null}

      {/* Collapsible Provider / Project / Model / Granularity Filter Drawer */}
      {filterOpen ? (
        <View
          style={{
            backgroundColor: theme.colors.surface2,
            borderRadius: 8,
            padding: 10,
            gap: 10,
            borderWidth: 1,
            borderColor: theme.colors.border,
          }}
        >
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <Text style={{ color: theme.colors.foreground, fontSize: fs.xs, fontWeight: "600" }}>
              {t(locale, "趋势粒度", "Trend Granularity")}
            </Text>
            {activeFilterCount > 0 || granularity !== "auto" ? (
              <Pressable accessibilityRole="button" hitSlop={6} onPress={onClearFilters}>
                <Text style={{ color: theme.colors.accent, fontSize: fs.xs, fontWeight: "600" }}>
                  {t(locale, "重置全部筛选", "Clear all filters")}
                </Text>
              </Pressable>
            ) : null}
          </View>
          <PillGroup
            theme={theme}
            compact
            value={granularity}
            onChange={onChangeGranularity}
            options={[
              { value: "auto", label: t(locale, "自动", "Auto") },
              { value: "hour", label: t(locale, "小时", "Hour") },
              { value: "day", label: t(locale, "天", "Day") },
              { value: "week", label: t(locale, "周", "Week") },
              { value: "month", label: t(locale, "月", "Month") },
            ]}
          />

          {availableProviders.length > 0 ? (
            <View style={{ gap: 4 }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs }}>
                {t(locale, "按工具 / Provider 过滤", "Filter by Provider")}
              </Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
                {availableProviders.map((p) => {
                  const on = selectedProviders.includes(p);
                  return (
                    <Pressable
                      key={p}
                      accessibilityRole="button"
                      accessibilityState={{ selected: on }}
                      onPress={() => onToggleProvider(p)}
                      style={({ pressed }) => ({
                        paddingHorizontal: 8,
                        paddingVertical: 4,
                        borderRadius: 6,
                        backgroundColor: on ? theme.colors.accent : theme.colors.surface0,
                        borderWidth: 1,
                        borderColor: on ? theme.colors.accent : theme.colors.border,
                        opacity: pressed ? 0.8 : 1,
                      })}
                    >
                      <Text
                        style={{
                          color: on ? theme.colors.accentForeground : theme.colors.foreground,
                          fontSize: fs.xs,
                        }}
                      >
                        {formatProviderLabel(p)}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}

          {availableProjects.length > 0 ? (
            <View style={{ gap: 4 }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs }}>
                {t(locale, "按项目过滤", "Filter by Project")}
              </Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: !selectedProjectId }}
                  onPress={() => onSelectProject(undefined)}
                  style={({ pressed }) => ({
                    paddingHorizontal: 8,
                    paddingVertical: 4,
                    borderRadius: 6,
                    backgroundColor: !selectedProjectId ? theme.colors.accent : theme.colors.surface0,
                    borderWidth: 1,
                    borderColor: !selectedProjectId ? theme.colors.accent : theme.colors.border,
                    opacity: pressed ? 0.8 : 1,
                  })}
                >
                  <Text
                    style={{
                      color: !selectedProjectId ? theme.colors.accentForeground : theme.colors.foreground,
                      fontSize: fs.xs,
                    }}
                  >
                    {t(locale, "全部项目", "All Projects")}
                  </Text>
                </Pressable>
                {availableProjects.slice(0, 20).map((prj) => {
                  const on = selectedProjectId === prj.id;
                  return (
                    <Pressable
                      key={prj.id}
                      accessibilityRole="button"
                      accessibilityState={{ selected: on }}
                      onPress={() => onSelectProject(on ? undefined : prj.id)}
                      style={({ pressed }) => ({
                        paddingHorizontal: 8,
                        paddingVertical: 4,
                        borderRadius: 6,
                        backgroundColor: on ? theme.colors.accent : theme.colors.surface0,
                        borderWidth: 1,
                        borderColor: on ? theme.colors.accent : theme.colors.border,
                        opacity: pressed ? 0.8 : 1,
                      })}
                    >
                      <Text
                        style={{
                          color: on ? theme.colors.accentForeground : theme.colors.foreground,
                          fontSize: fs.xs,
                        }}
                      >
                        {prj.name}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}

          {availableModels.length > 0 ? (
            <View style={{ gap: 6 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs }}>
                  {t(locale, `按模型过滤（共 ${availableModels.length} 个，可多选）`, `Filter by Models (${availableModels.length})`)}
                </Text>
                {availableModels.length > 18 && !modelFilterQuery.trim() ? (
                  <Pressable accessibilityRole="button" hitSlop={6} onPress={() => setShowAllModels((v) => !v)}>
                    <Text style={{ color: theme.colors.accent, fontSize: fs.xs, fontWeight: "600" }}>
                      {showAllModels
                        ? t(locale, "收起", "Show less")
                        : t(locale, `展开全部 (${availableModels.length})`, `Show all (${availableModels.length})`)}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
              {availableModels.length > 12 ? (
                <TextInput
                  value={modelFilterQuery}
                  onChangeText={setModelFilterQuery}
                  placeholder={t(locale, "搜索筛选模型…", "Search models…")}
                  placeholderTextColor={theme.colors.foregroundMuted}
                  style={{
                    backgroundColor: theme.colors.surface0,
                    color: theme.colors.foreground,
                    borderColor: theme.colors.border,
                    borderWidth: 1,
                    borderRadius: 6,
                    paddingHorizontal: 8,
                    paddingVertical: 4,
                    fontSize: fs.xs,
                  }}
                />
              ) : null}
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
                {visibleModels.map((m) => {
                  const on = selectedModels.includes(m);
                  return (
                    <Pressable
                      key={m}
                      accessibilityRole="button"
                      accessibilityState={{ selected: on }}
                      onPress={() => onToggleModel(m)}
                      style={({ pressed }) => ({
                        paddingHorizontal: 8,
                        paddingVertical: 4,
                        borderRadius: 6,
                        backgroundColor: on ? theme.colors.accent : theme.colors.surface0,
                        borderWidth: 1,
                        borderColor: on ? theme.colors.accent : theme.colors.border,
                        opacity: pressed ? 0.8 : 1,
                      })}
                    >
                      <Text
                        style={{
                          color: on ? theme.colors.accentForeground : theme.colors.foreground,
                          fontSize: fs.xs,
                        }}
                      >
                        {shortModelName(m)}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
