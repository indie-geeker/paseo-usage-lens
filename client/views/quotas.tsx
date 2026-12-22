import { Icon, ProviderIcon } from "@getpaseo/plugin/client/ui";
import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type {
  QuotaDisplayMode,
  QuotaProviderCard,
  QuotaSnapshot,
  QuotaWindow,
} from "../../shared/contracts";
import {
  formatDateTimeShort,
  formatQuotaStatusLabel,
  t,
  type Locale,
} from "../../shared/format";
import { withAlpha } from "../../shared/palette";
import {
  formatResetCountdown,
  normalizePoolLabel,
  quotaHeadroomLevel,
  resolvePinnedQuotaItems,
} from "../../shared/quotas";
import {
  CardFrame,
  fontSizes,
  PillGroup,
  ProgressMeterBar,
  TABULAR,
  TagBadge,
  type Theme,
} from "../charts";
import { useQuotaPinning, useRefreshProviderQuota } from "../hooks";
import { QuotaProviderRefreshButton } from "../quota-refresh";

type QuotaViewLayout = "aligned" | "cards";

function meterColor(theme: Theme, quotaWin: QuotaWindow, mode: QuotaDisplayMode): string {
  const level = quotaHeadroomLevel(quotaWin.remainingPct, quotaWin.tone);
  if (level === "danger") return theme.colors.statusDanger;
  if (level === "warning") return theme.colors.statusWarning;
  if (level === "ok") {
    return mode === "remaining" ? theme.colors.statusSuccess : theme.colors.accent;
  }
  return theme.colors.accent;
}

function headroomColor(theme: Theme, pct: number | null | undefined): string {
  const level = quotaHeadroomLevel(pct);
  if (level === "danger") return theme.colors.statusDanger;
  if (level === "warning") return theme.colors.statusWarning;
  if (level === "ok") return theme.colors.statusSuccess;
  return theme.colors.foregroundMuted;
}

function primaryPctText(quotaWin: QuotaWindow, mode: QuotaDisplayMode, locale: Locale): string {
  const val = mode === "remaining" ? quotaWin.remainingPct : quotaWin.usedPct;
  if (val == null) return "—";
  const rounded = Math.abs(val - Math.round(val)) < 0.05 ? `${Math.round(val)}%` : `${val.toFixed(1)}%`;
  return mode === "remaining"
    ? `${rounded} ${t(locale, "剩余", "left")}`
    : `${rounded} ${t(locale, "已用", "used")}`;
}

function paceStatusLabel(
  quotaWin: QuotaWindow,
  locale: Locale,
): { text: string; tone: "headroom" | "pace" | "warn" } | null {
  if (quotaWin.usedPct == null || quotaWin.paceUsedPct == null) return null;
  const diff = quotaWin.usedPct - quotaWin.paceUsedPct;
  if (diff >= 15) {
    return {
      text: t(locale, `超速 +${Math.round(diff)}%`, `Ahead +${Math.round(diff)}%`),
      tone: "warn",
    };
  }
  if (diff <= -10) {
    return {
      text: t(locale, "余裕", "Headroom"),
      tone: "headroom",
    };
  }
  return {
    text: t(locale, "平稳", "On pace"),
    tone: "pace",
  };
}

function GroupPinButton({
  theme,
  locale,
  pinnedCount,
  totalCount,
  onPress,
}: {
  theme: Theme;
  locale: Locale;
  pinnedCount: number;
  totalCount: number;
  onPress: () => void;
}) {
  const fs = fontSizes(theme);
  if (totalCount === 0) return null;
  const allPinned = pinnedCount >= totalCount;
  const partial = pinnedCount > 0 && !allPinned;
  const active = allPinned || partial;
  const label = allPinned
    ? t(locale, "已钉住", "Pinned")
    : partial
      ? `${pinnedCount}/${totalCount}`
      : t(locale, "钉住", "Pin");

  return (
    <Pressable
      hitSlop={4}
      accessibilityRole="button"
      accessibilityLabel={
        allPinned
          ? t(locale, "取消钉住该模型全部额度", "Unpin all windows in this pool")
          : t(locale, "钉住该模型全部额度到侧边栏", "Pin all windows in this pool to sidebar")
      }
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        paddingHorizontal: 7,
        paddingVertical: 3,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: active
          ? withAlpha(theme.colors.accent, 0.55)
          : withAlpha(theme.colors.border, 0.8),
        backgroundColor: active
          ? withAlpha(theme.colors.accent, pressed ? 0.26 : 0.16)
          : pressed
            ? theme.colors.surface2
            : "transparent",
      })}
    >
      <Icon
        name="Pin"
        size={11}
        color={active ? theme.colors.accent : theme.colors.foregroundMuted}
      />
      <Text
        style={[
          {
            color: active ? theme.colors.accent : theme.colors.foregroundMuted,
            fontSize: fs.xxs,
            fontWeight: "600",
          },
          TABULAR,
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function WindowMeterBlock({
  theme,
  locale,
  quotaWin,
  mode,
  slotTitle,
  pinned = false,
  onTogglePin,
}: {
  theme: Theme;
  locale: Locale;
  quotaWin: QuotaWindow | null;
  mode: QuotaDisplayMode;
  slotTitle: string;
  pinned?: boolean;
  onTogglePin?: () => void;
}) {
  const fs = fontSizes(theme);
  if (!quotaWin) {
    return (
      <View
        style={{
          flex: 1,
          minWidth: 140,
          backgroundColor: withAlpha(theme.colors.surface2, 0.5),
          borderRadius: 8,
          padding: 10,
          justifyContent: "center",
          borderWidth: 1,
          borderColor: withAlpha(theme.colors.border, 0.5),
        }}
      >
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xxs, fontWeight: "600" }}>
          {slotTitle}
        </Text>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs, marginTop: 4 }}>
          {t(locale, "该模型无此周期额度", "Not reported")}
        </Text>
      </View>
    );
  }

  const color = meterColor(theme, quotaWin, mode);
  const ratio =
    mode === "remaining"
      ? (quotaWin.remainingPct ?? 0) / 100
      : (quotaWin.usedPct ?? 0) / 100;
  const paceRatio =
    mode === "remaining"
      ? quotaWin.paceRemainingPct != null
        ? quotaWin.paceRemainingPct / 100
        : null
      : quotaWin.paceUsedPct != null
        ? quotaWin.paceUsedPct / 100
        : null;
  const pace = paceStatusLabel(quotaWin, locale);
  const runsOutTs = quotaWin.runsOutAt ? Date.parse(quotaWin.runsOutAt) : Number.NaN;
  const level = quotaHeadroomLevel(quotaWin.remainingPct, quotaWin.tone);

  return (
    <View
      style={{
        flex: 1,
        minWidth: 140,
        backgroundColor: theme.colors.surface2,
        borderRadius: 9,
        padding: 10,
        gap: 6,
        borderWidth: 1,
        borderColor:
          level === "danger"
            ? withAlpha(theme.colors.statusDanger, 0.55)
            : level === "warning"
              ? withAlpha(theme.colors.statusWarning, 0.45)
              : theme.colors.border,
      }}
    >
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
        <Text numberOfLines={1} style={{ flex: 1, color: theme.colors.foregroundMuted, fontSize: fs.xs, fontWeight: "600" }}>
          {slotTitle}
        </Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
          {pace ? (
            <TagBadge
              theme={theme}
              label={pace.text}
              color={
                pace.tone === "warn"
                  ? theme.colors.statusWarning
                  : pace.tone === "headroom"
                    ? theme.colors.statusSuccess
                    : theme.colors.accent
              }
            />
          ) : null}
          {onTogglePin ? (
            <Pressable
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel={
                pinned
                  ? t(locale, `取消钉住 ${quotaWin.fullLabel}`, `Unpin ${quotaWin.fullLabel}`)
                  : t(locale, `钉住 ${quotaWin.fullLabel} 到 Usage Lens 下方`, `Pin ${quotaWin.fullLabel} below Usage Lens`)
              }
              onPress={onTogglePin}
              style={({ pressed }) => ({
                alignItems: "center",
                justifyContent: "center",
                width: 24,
                height: 22,
                borderRadius: 6,
                borderWidth: 1,
                borderColor: pinned
                  ? withAlpha(theme.colors.accent, 0.55)
                  : withAlpha(theme.colors.border, 0.7),
                backgroundColor: pinned
                  ? withAlpha(theme.colors.accent, pressed ? 0.28 : 0.18)
                  : pressed
                    ? theme.colors.surface1
                    : "transparent",
              })}
            >
              <Icon
                name="Pin"
                size={12}
                color={pinned ? theme.colors.accent : theme.colors.foregroundMuted}
              />
            </Pressable>
          ) : null}
        </View>
      </View>

      <Text style={[{ color, fontSize: fs.lg, fontWeight: "700" }, TABULAR]}>
        {primaryPctText(quotaWin, mode, locale)}
      </Text>

      <ProgressMeterBar
        theme={theme}
        ratio={ratio}
        paceRatio={paceRatio}
        color={color}
        height={8}
      />

      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
        <Text numberOfLines={1} style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xxs }, TABULAR]}>
          {formatResetCountdown(quotaWin.resetsAt, locale)}
        </Text>
        <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xxs }, TABULAR]}>
          {mode === "remaining" && quotaWin.usedPct != null
            ? `${t(locale, "已用", "Used")} ${Math.round(quotaWin.usedPct)}%`
            : mode === "used" && quotaWin.remainingPct != null
              ? `${t(locale, "剩", "Left")} ${Math.round(quotaWin.remainingPct)}%`
              : ""}
        </Text>
      </View>

      {Number.isFinite(runsOutTs) ? (
        <Text numberOfLines={1} style={[{ color: theme.colors.statusDanger, fontSize: fs.xxs, fontWeight: "600" }, TABULAR]}>
          ⚠ {t(locale, "按当前速度预计耗尽于", "Est. runs out")}: {formatDateTimeShort(runsOutTs)}
        </Text>
      ) : null}
    </View>
  );
}

function QuotaProviderCardSection({
  provider,
  theme,
  locale,
  compact,
  mode,
  aligned,
  title5h,
  titleWeekly,
  pinning,
}: {
  provider: QuotaProviderCard;
  theme: Theme;
  locale: Locale;
  compact: boolean;
  mode: QuotaDisplayMode;
  aligned: boolean;
  title5h: string;
  titleWeekly: string;
  pinning: ReturnType<typeof useQuotaPinning>;
}) {
  const fs = fontSizes(theme);
  const refreshState = useRefreshProviderQuota();
  const isUnchecked = provider.status === "not_fetched";
  const skipEmptySlots =
    provider.groups.length === 0 &&
    (isUnchecked || provider.status === "unavailable" || provider.status === "error");
  const sections = skipEmptySlots
    ? []
    : provider.groups.length > 0
      ? provider.groups
      : aligned
        ? [null]
        : [];
  const singleGroup = provider.groups.length === 1 ? provider.groups[0] : null;
  const renderGroupPin = (group: (typeof provider.groups)[number]) => (
    <GroupPinButton
      theme={theme}
      locale={locale}
      pinnedCount={group.windows.filter((w) => pinning.isWindowPinned(provider, w.id)).length}
      totalCount={group.windows.length}
      onPress={() => void pinning.toggleGroup(provider, group)}
    />
  );
  const renderWindow = (win: QuotaWindow | null, title: string) => (
    <WindowMeterBlock
      key={win?.id ?? title}
      theme={theme}
      locale={locale}
      quotaWin={win}
      mode={mode}
      slotTitle={title}
      pinned={win != null && pinning.isWindowPinned(provider, win.id)}
      onTogglePin={win ? () => void pinning.toggleWindow(provider, win.id) : undefined}
    />
  );
  const renderLabeledWindow = (win: QuotaWindow) =>
    renderWindow(
      win,
      win.kind === "5h" ? title5h : win.kind === "weekly" ? titleWeekly : win.label,
    );

  return (
    <View
      style={{
        backgroundColor: theme.colors.surface1,
        borderColor: provider.status === "error" ? theme.colors.statusDanger : theme.colors.border,
        borderWidth: 1,
        borderRadius: 12,
        padding: 12,
        gap: 10,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <ProviderIcon provider={provider.providerId} size={18} color={theme.colors.foregroundMuted} />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
            <Text
              numberOfLines={1}
              style={{ color: theme.colors.foreground, fontSize: fs.base, fontWeight: "700", flexShrink: 1 }}
            >
              {provider.displayName}
            </Text>
            {provider.planLabel ? (
              <TagBadge theme={theme} label={provider.planLabel} color={theme.colors.accent} />
            ) : null}
            {provider.status !== "available" ? (
              <TagBadge
                theme={theme}
                label={formatQuotaStatusLabel(provider.status, locale)}
                color={
                  provider.status === "error"
                    ? theme.colors.statusDanger
                    : provider.status === "not_fetched"
                      ? theme.colors.foregroundMuted
                      : theme.colors.statusWarning
                }
              />
            ) : null}
          </View>
          {provider.accountLabel ? (
            <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs }}>
              {provider.accountLabel}
            </Text>
          ) : null}
        </View>
        {singleGroup && !singleGroup.groupLabel ? renderGroupPin(singleGroup) : null}
        <QuotaProviderRefreshButton
          provider={provider}
          theme={theme}
          locale={locale}
          refreshState={refreshState}
        />
      </View>

      {isUnchecked ? (
        <View
          style={{
            backgroundColor: theme.colors.surface2,
            borderRadius: 9,
            paddingHorizontal: 12,
            paddingVertical: 10,
            borderWidth: 1,
            borderColor: withAlpha(theme.colors.border, 0.7),
            flexDirection: compact ? "column" : "row",
            justifyContent: "space-between",
            alignItems: compact ? "flex-start" : "center",
            gap: 10,
          }}
        >
          <Text style={{ flex: 1, color: theme.colors.foregroundMuted, fontSize: fs.xs }}>
            {t(
              locale,
              `尚未检查。${provider.displayName} 额度仅在你手动刷新时更新。`,
              `Not checked yet. ${provider.displayName} usage updates only when you refresh it.`,
            )}
          </Text>
          <QuotaProviderRefreshButton
            provider={provider}
            theme={theme}
            locale={locale}
            label={t(locale, "立即刷新", "Refresh")}
            refreshState={refreshState}
          />
        </View>
      ) : null}

      {provider.error ? (
        <Text style={{ color: theme.colors.statusDanger, fontSize: fs.xs }}>
          ⚠ {provider.error}
        </Text>
      ) : null}

      {sections.map((group, index) => {
        const showGroupHeader = group && (group.groupLabel != null || sections.length > 1);
        const groupTitle = group?.groupLabel
          ? normalizePoolLabel(group.groupLabel)
          : t(locale, "通用额度", "General quotas");
        const windows = group?.windows ?? [];
        const additionalWindows = aligned
          ? windows.filter((w) => w.id !== group?.window5h?.id && w.id !== group?.windowWeekly?.id)
          : windows;

        return (
          <View
            key={group?.id ?? "empty"}
            style={
              index === 0
                ? { gap: 8 }
                : {
                    gap: 8,
                    borderTopWidth: 1,
                    borderTopColor: theme.colors.border,
                    paddingTop: 10,
                  }
            }
          >
            {showGroupHeader ? (
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                <Text style={{ color: theme.colors.foreground, fontSize: fs.sm, fontWeight: "700" }}>
                  {groupTitle}
                </Text>
                {renderGroupPin(group)}
              </View>
            ) : null}
            {aligned ? (
              <View style={{ flexDirection: compact ? "column" : "row", gap: 10 }}>
                {renderWindow(group?.window5h ?? null, title5h)}
                {renderWindow(group?.windowWeekly ?? null, titleWeekly)}
              </View>
            ) : null}
            {additionalWindows.length > 0 ? (
              <View style={{ flexDirection: compact ? "column" : "row", flexWrap: "wrap", gap: 8 }}>
                {additionalWindows.map(renderLabeledWindow)}
              </View>
            ) : null}
          </View>
        );
      })}

      {provider.balances.length > 0 || provider.details.length > 0 ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {provider.balances.map((b) => (
            <TagBadge
              key={b.id}
              theme={theme}
              label={`${b.label}: ${b.remaining ?? b.used ?? 0} ${b.unit}`}
              color={
                b.tone === "danger"
                  ? theme.colors.statusDanger
                  : b.tone === "warning"
                    ? theme.colors.statusWarning
                    : theme.colors.foregroundMuted
              }
            />
          ))}
          {provider.details.map((d) => (
            <TagBadge key={d.id} theme={theme} label={`${d.label}: ${d.value}`} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

export function QuotasView({
  theme,
  locale,
  compact,
  snapshot,
  defaultMode = "remaining",
  onRefresh,
  refreshing = false,
}: {
  theme: Theme;
  locale: Locale;
  compact: boolean;
  snapshot: QuotaSnapshot;
  defaultMode?: QuotaDisplayMode;
  onRefresh?: () => void;
  refreshing?: boolean;
}) {
  const fs = fontSizes(theme);
  const pinning = useQuotaPinning();
  const [localMode, setLocalMode] = useState<QuotaDisplayMode>(defaultMode);
  const mode = pinning.ready ? pinning.quotaDisplayMode : localMode;
  const handleModeChange = (next: QuotaDisplayMode) => {
    setLocalMode(next);
    if (pinning.ready) void pinning.setQuotaDisplayMode(next);
  };
  const [layoutMode, setLayoutMode] = useState<QuotaViewLayout>("aligned");

  const pinnedGroups = useMemo(
    () => resolvePinnedQuotaItems(snapshot, pinning.pinnedKeys),
    [snapshot, pinning.pinnedKeys],
  );
  const pinnedWindowCount = useMemo(
    () => pinnedGroups.reduce((sum, g) => sum + g.windows.length, 0),
    [pinnedGroups],
  );

  const groups = useMemo(
    () => snapshot.providers.flatMap((provider) => provider.groups),
    [snapshot.providers],
  );

  const lowest5h = useMemo(() => {
    let best: { title: string; pct: number } | null = null;
    for (const group of groups) {
      const rem = group.window5h?.remainingPct;
      if (rem != null && (best == null || rem < best.pct)) {
        best = { title: normalizePoolLabel(group.displayTitle), pct: rem };
      }
    }
    return best;
  }, [groups]);

  const lowestWeekly = useMemo(() => {
    let best: { title: string; pct: number } | null = null;
    for (const group of groups) {
      const rem = group.windowWeekly?.remainingPct;
      if (rem != null && (best == null || rem < best.pct)) {
        best = { title: normalizePoolLabel(group.displayTitle), pct: rem };
      }
    }
    return best;
  }, [groups]);

  const aligned = layoutMode === "aligned";
  const title5h = t(locale, "5 小时限额", "5-Hour Limit");
  const titleWeekly = t(locale, "每周限额", "Weekly Limit");

  const fetchedLabel = useMemo(() => {
    const ts = Date.parse(snapshot.fetchedAt);
    return Number.isFinite(ts) ? formatDateTimeShort(ts) : snapshot.fetchedAt;
  }, [snapshot.fetchedAt]);

  return (
    <View style={{ gap: 12 }}>
      {/* Unified Header & Controls */}
      <View
        style={{
          backgroundColor: theme.colors.surface1,
          borderColor: theme.colors.border,
          borderWidth: 1,
          borderRadius: 12,
          padding: 12,
          gap: 10,
        }}
      >
        <View
          style={{
            flexDirection: compact ? "column" : "row",
            justifyContent: "space-between",
            alignItems: compact ? "flex-start" : "center",
            gap: 8,
          }}
        >
          <View style={{ gap: 2 }}>
            <Text style={{ color: theme.colors.foreground, fontSize: fs.base, fontWeight: "700" }}>
              {t(locale, "模型剩余额度", "Model Remaining Quotas")}
            </Text>
            <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xs }, TABULAR]}>
              {t(
                locale,
                `统一按 5 小时 → 每周排序 · 更新于 ${fetchedLabel}`,
                `Ordered 5-Hour → Weekly · Updated ${fetchedLabel}`,
              )}
            </Text>
          </View>

          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
            <PillGroup
              theme={theme}
              compact
              value={mode}
              onChange={handleModeChange}
              options={[
                { value: "remaining", label: t(locale, "剩余额度 %", "Remaining %") },
                { value: "used", label: t(locale, "已用额度 %", "Used %") },
              ]}
            />
            <PillGroup
              theme={theme}
              compact
              value={layoutMode}
              onChange={setLayoutMode}
              options={[
                { value: "aligned", label: t(locale, "统一对齐", "Aligned") },
                { value: "cards", label: t(locale, "按服务商卡片", "By Provider") },
              ]}
            />
            {onRefresh ? (
              <Pressable
                accessibilityRole="button"
                disabled={refreshing}
                onPress={onRefresh}
                style={({ pressed }) => ({
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  paddingHorizontal: 9,
                  paddingVertical: 5,
                  borderRadius: 7,
                  backgroundColor: theme.colors.surface2,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  opacity: pressed ? 0.78 : 1,
                })}
              >
                <Icon name="RotateCw" size={12} color={theme.colors.foreground} />
                <Text style={{ color: theme.colors.foreground, fontSize: fs.xs, fontWeight: "600" }}>
                  {refreshing ? t(locale, "重载中…", "Reloading…") : t(locale, "重载列表", "Reload")}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>

        {/* Quick Health Strip (unified 10%/30% headroom thresholds) */}
        <View style={{ flexDirection: compact ? "column" : "row", gap: 8 }}>
          <View
            style={{
              flex: 1,
              backgroundColor: theme.colors.surface2,
              borderRadius: 8,
              padding: 9,
              gap: 2,
            }}
          >
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xxs }}>
              {t(locale, "5 小时窗口最低剩余", "Tightest 5-Hour Limit")}
            </Text>
            <Text
              numberOfLines={1}
              style={[
                {
                  color: headroomColor(theme, lowest5h?.pct),
                  fontSize: fs.base,
                  fontWeight: "700",
                },
                TABULAR,
              ]}
            >
              {lowest5h ? `${lowest5h.pct.toFixed(1)}% · ${lowest5h.title}` : "—"}
            </Text>
          </View>

          <View
            style={{
              flex: 1,
              backgroundColor: theme.colors.surface2,
              borderRadius: 8,
              padding: 9,
              gap: 2,
            }}
          >
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xxs }}>
              {t(locale, "每周窗口最低剩余", "Tightest Weekly Limit")}
            </Text>
            <Text
              numberOfLines={1}
              style={[
                {
                  color: headroomColor(theme, lowestWeekly?.pct),
                  fontSize: fs.base,
                  fontWeight: "700",
                },
                TABULAR,
              ]}
            >
              {lowestWeekly ? `${lowestWeekly.pct.toFixed(1)}% · ${lowestWeekly.title}` : "—"}
            </Text>
          </View>

          <View
            style={{
              flex: 1,
              backgroundColor: theme.colors.surface2,
              borderRadius: 8,
              padding: 9,
              gap: 2,
            }}
          >
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xxs }}>
                {t(locale, "侧边栏钉住额度", "Pinned to Sidebar")}
              </Text>
              {pinning.pinnedKeys.length > 0 ? (
                <Pressable accessibilityRole="button" hitSlop={6} onPress={() => void pinning.clearAllPins()}>
                  <Text style={{ color: theme.colors.accent, fontSize: fs.xxs, fontWeight: "600" }}>
                    {t(locale, "清空", "Clear")}
                  </Text>
                </Pressable>
              ) : null}
            </View>
            <Text numberOfLines={1} style={[{ color: theme.colors.foreground, fontSize: fs.base, fontWeight: "700" }, TABULAR]}>
              {pinnedWindowCount > 0
                ? t(
                    locale,
                    `已钉住 ${pinnedWindowCount} 个窗口 · ${pinnedGroups.length} 个模型池`,
                    `${pinnedWindowCount} pinned · ${pinnedGroups.length} pools`,
                  )
                : t(
                    locale,
                    `${groups.length} 个额度池 · 点 📌 钉住到侧边栏`,
                    `${groups.length} pools · Tap 📌 to pin`,
                  )}
            </Text>
          </View>
        </View>
      </View>

      {snapshot.providers.length === 0 ? (
        <CardFrame theme={theme} title={t(locale, "暂无 Paseo 原生额度数据", "No Paseo Usage Providers Available")}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.sm }}>
            {t(
              locale,
              "Paseo 当前未返回任何已登录服务商的额度报告。请确认已在 Paseo 中登录 Antigravity、Codex 或 Claude，或点击右上角重载。",
              "No provider usage readings returned by Paseo. Ensure providers are logged in or tap Reload.",
            )}
          </Text>
        </CardFrame>
      ) : (
        <View style={{ gap: 10 }}>
          {snapshot.providers.map((provider) => (
            <QuotaProviderCardSection
              key={provider.id}
              provider={provider}
              theme={theme}
              locale={locale}
              compact={compact}
              mode={mode}
              aligned={aligned}
              title5h={title5h}
              titleWeekly={titleWeekly}
              pinning={pinning}
            />
          ))}
        </View>
      )}
    </View>
  );
}
