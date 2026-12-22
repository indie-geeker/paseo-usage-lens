import type {
  PluginComposerPillItemProps,
  PluginComposerPillPopoverProps,
  PluginIconProps,
  PluginPopoverProps,
  PluginSidebarItemProps,
  PluginWorkspaceRowBadgeItemProps,
} from "@getpaseo/plugin/client";
import {
  ComposerPill,
  Icon,
  Loading,
  ProviderIcon,
  ScrollView,
  SidebarRow,
  useToast,
  WorkspaceRowBadge,
} from "@getpaseo/plugin/client/ui";
import { useMemo, useState, type ComponentType } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import type { QuotaDisplayMode, QuotaWindow } from "../shared/contracts";
import {
  formatDateTimeShort,
  formatMs,
  formatPct,
  formatTokens,
  formatTps,
  formatUsd,
  shortModelName,
  t,
  type Locale,
} from "../shared/format";
import { withAlpha } from "../shared/palette";
import {
  formatCompactQuotaPct,
  formatResetCountdown,
  normalizePoolLabel,
  packPinnedQuotaRows,
  quotaHeadroomLevel,
  resolvePinnedQuotaItems,
  resolvePinnedUncheckedProviders,
  shortQuotaWindowTag,
  type PinnedUncheckedProvider,
} from "../shared/quotas";
import { fontSizes, PillGroup, ProgressMeterBar, TABULAR, TagBadge, type Theme } from "./charts";
import {
  useAgentTelemetry,
  useLocale,
  useQuotaPinning,
  useQuotaSnapshot,
  useRefreshProviderQuota,
  useSidebarSummary,
  useStudioSettings,
  useWorkspaceBadges,
} from "./hooks";
import { QuotaProviderRefreshButton } from "./quota-refresh";
import { setHoverTitle } from "./web";

const CLAUDE_GPT_POOL_TITLE = "Antigravity · Claude & GPT";

// Cache stable icon components per providerId so SidebarRow never remounts icons on re-render
const providerIconCache = new Map<string, ComponentType<PluginIconProps>>();
function getStableProviderIcon(providerId: string): ComponentType<PluginIconProps> {
  let Comp = providerIconCache.get(providerId);
  if (!Comp) {
    Comp = function CachedProviderIcon({ size = 14, color }: PluginIconProps) {
      return <ProviderIcon provider={providerId} size={size} color={color} />;
    };
    providerIconCache.set(providerId, Comp);
  }
  return Comp;
}

function compactQuotaColor(theme: Theme, win: QuotaWindow): string {
  const level = quotaHeadroomLevel(win.remainingPct, win.tone);
  if (level === "danger") return theme.colors.statusDanger;
  if (level === "warning") return theme.colors.statusWarning;
  return theme.colors.foreground;
}

function quotaBarColor(theme: Theme, win: QuotaWindow, mode: QuotaDisplayMode): string {
  const level = quotaHeadroomLevel(win.remainingPct, win.tone);
  if (level === "danger") return theme.colors.statusDanger;
  if (level === "warning") return theme.colors.statusWarning;
  if (level === "ok") {
    return mode === "remaining" ? theme.colors.statusSuccess : theme.colors.accent;
  }
  return theme.colors.accent;
}

function quotaPctLabel(win: QuotaWindow, mode: QuotaDisplayMode, locale: Locale): string {
  const pct = formatCompactQuotaPct(win, mode);
  if (pct === "—") return "—";
  return mode === "remaining"
    ? `${pct} ${t(locale, "剩余", "left")}`
    : `${pct} ${t(locale, "已用", "used")}`;
}

function formatSafeRunsOut(runsOutAt: string | null): string | null {
  if (!runsOutAt) return null;
  const ts = Date.parse(runsOutAt);
  if (!Number.isFinite(ts)) return null;
  return formatDateTimeShort(ts);
}

function QuotasPopoverBody({
  theme,
  locale,
  close,
  openScreen,
}: {
  theme: Theme;
  locale: Locale;
  close: () => void;
  openScreen: PluginPopoverProps["openScreen"];
}) {
  const fs = fontSizes(theme);
  const pinning = useQuotaPinning();
  const quotaQuery = useQuotaSnapshot(true);
  const mode = pinning.quotaDisplayMode;
  const snapshot = quotaQuery.data;

  const pinnedGroups = useMemo(
    () => (snapshot ? resolvePinnedQuotaItems(snapshot, pinning.pinnedKeys) : []),
    [snapshot, pinning.pinnedKeys],
  );
  const pinnedCount = useMemo(
    () => pinnedGroups.reduce((s, g) => s + g.windows.length, 0),
    [pinnedGroups],
  );

  return (
    <View style={{ flex: 1, minHeight: 0, gap: 10 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <PillGroup
            theme={theme}
            compact
            value={mode}
            onChange={(next) => void pinning.setQuotaDisplayMode(next)}
            options={[
              { value: "remaining", label: t(locale, "剩余 %", "Left %") },
              { value: "used", label: t(locale, "已用 %", "Used %") },
            ]}
          />
          <PillGroup
            theme={theme}
            compact
            value={pinning.sidebarLayout}
            onChange={(next) => void pinning.setSidebarLayout(next)}
            options={[
              { value: "compact", label: t(locale, "自动", "Auto") },
              { value: "rows", label: t(locale, "分行", "Rows") },
            ]}
          />
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Pressable
            hitSlop={6}
            disabled={quotaQuery.isFetching}
            accessibilityRole="button"
            accessibilityLabel={t(locale, "重载额度列表", "Reload quota snapshot")}
            onPress={() => void quotaQuery.refetch()}
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              gap: 3,
              paddingHorizontal: 5,
              paddingVertical: 3,
              borderRadius: 6,
              backgroundColor: pressed ? theme.colors.surface2 : "transparent",
            })}
          >
            <Icon
              name="RotateCw"
              size={12}
              color={quotaQuery.isFetching ? theme.colors.accent : theme.colors.foregroundMuted}
            />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            hitSlop={6}
            onPress={() => {
              close();
              openScreen({ screenId: "lens", params: { tab: "quotas" } });
            }}
          >
            <Text style={{ color: theme.colors.accent, fontSize: fs.xs, fontWeight: "600" }}>
              {t(locale, "详情 →", "Details →")}
            </Text>
          </Pressable>
        </View>
      </View>

      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xxs }}>
          {pinnedCount > 0
            ? t(
                locale,
                `已钉住 ${pinnedCount} 项到侧边栏 · 卡片右上刷新可强制拉取最新`,
                `${pinnedCount} pinned to sidebar · Card refresh forces live fetch`,
              )
            : t(
                locale,
                "点击右侧 📌 将指定模型额度钉住到 Usage Lens 下方",
                "Tap 📌 to pin model quotas below Usage Lens",
              )}
        </Text>
        {pinning.pinnedKeys.length > 0 ? (
          <Pressable accessibilityRole="button" hitSlop={6} onPress={() => void pinning.clearAllPins()}>
            <Text style={{ color: theme.colors.accent, fontSize: fs.xxs, fontWeight: "600" }}>
              {t(locale, "清空", "Clear")}
            </Text>
          </Pressable>
        ) : null}
      </View>

      {quotaQuery.isPending && !snapshot ? (
        <View style={{ minHeight: 120, justifyContent: "center" }}>
          <Loading />
        </View>
      ) : quotaQuery.isError && !snapshot ? (
        <View style={{ gap: 8, paddingVertical: 8 }}>
          <Text style={{ color: theme.colors.statusDanger, fontSize: fs.xs }}>
            {t(locale, "读取额度失败：", "Failed to read quotas: ")}
            {quotaQuery.error instanceof Error ? quotaQuery.error.message : String(quotaQuery.error)}
          </Text>
          <Pressable accessibilityRole="button" onPress={() => void quotaQuery.refetch()}>
            <Text style={{ color: theme.colors.accent, fontSize: fs.xs, fontWeight: "600" }}>
              {t(locale, "重试", "Retry")}
            </Text>
          </Pressable>
        </View>
      ) : !snapshot || snapshot.providers.length === 0 ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs }}>
          {t(
            locale,
            "暂无 Paseo 原生额度数据，请确认已登录相关模型服务商。",
            "No provider quota readings available yet.",
          )}
        </Text>
      ) : (
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 8 }}>
          {snapshot.providers.map((provider) => (
            <View
              key={provider.id}
              style={{
                backgroundColor: theme.colors.surface1,
                borderColor: theme.colors.border,
                borderWidth: 1,
                borderRadius: 10,
                padding: 10,
                gap: 8,
              }}
            >
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 0 }}>
                  <ProviderIcon provider={provider.providerId} size={15} color={theme.colors.foregroundMuted} />
                  <Text
                    numberOfLines={1}
                    style={{ color: theme.colors.foreground, fontSize: fs.sm, fontWeight: "700", flexShrink: 1 }}
                  >
                    {provider.displayName}
                  </Text>
                  {provider.planLabel ? (
                    <TagBadge theme={theme} label={provider.planLabel} color={theme.colors.accent} />
                  ) : null}
                </View>
                {provider.accountLabel ? (
                  <Text
                    numberOfLines={1}
                    style={{ color: theme.colors.foregroundMuted, fontSize: fs.xxs, maxWidth: 130 }}
                  >
                    {provider.accountLabel}
                  </Text>
                ) : null}
                <QuotaProviderRefreshButton provider={provider} theme={theme} locale={locale} />
              </View>

              {provider.error ? (
                <Text style={{ color: theme.colors.statusDanger, fontSize: fs.xxs }}>
                  ⚠ {provider.error}
                </Text>
              ) : null}

              {provider.status === "not_fetched" ? (
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs }}>
                  {t(
                    locale,
                    `尚未检查。${provider.displayName} 额度仅在你手动刷新时更新。`,
                    `Not checked yet. ${provider.displayName} usage updates only when you refresh it.`,
                  )}
                </Text>
              ) : null}

              {provider.groups.length > 0 ? (
              <View style={{ gap: 8 }}>
                {provider.groups.map((group) =>
                  group.windows.map((win) => {
                    const pinned = pinning.isWindowPinned(provider, win.id);
                    const color = quotaBarColor(theme, win, mode);
                    const ratio =
                      mode === "remaining"
                        ? (win.remainingPct ?? 0) / 100
                        : (win.usedPct ?? 0) / 100;
                    const paceRatio =
                      mode === "remaining"
                        ? win.paceRemainingPct != null
                          ? win.paceRemainingPct / 100
                          : null
                        : win.paceUsedPct != null
                          ? win.paceUsedPct / 100
                          : null;
                    const title = group.groupLabel
                      ? `${normalizePoolLabel(group.groupLabel)} · ${win.label}`
                      : win.label;
                    const runsOutLabel = formatSafeRunsOut(win.runsOutAt);

                    return (
                      <View key={`${group.id}:${win.id}`} style={{ gap: 4 }}>
                        <View
                          style={{
                            flexDirection: "row",
                            justifyContent: "space-between",
                            alignItems: "center",
                            gap: 6,
                          }}
                        >
                          <Text
                            numberOfLines={1}
                            style={{ flex: 1, color: theme.colors.foreground, fontSize: fs.xs, fontWeight: "600" }}
                          >
                            {title}
                          </Text>
                          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                            <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xs, fontWeight: "600" }, TABULAR]}>
                              {quotaPctLabel(win, mode, locale)}
                            </Text>
                            <Pressable
                              hitSlop={6}
                              accessibilityRole="button"
                              accessibilityLabel={
                                pinned
                                  ? t(locale, `取消钉住 ${title}`, `Unpin ${title}`)
                                  : t(locale, `钉住 ${title}`, `Pin ${title}`)
                              }
                              onPress={() => void pinning.toggleWindow(provider, win.id)}
                              style={({ pressed }) => ({
                                alignItems: "center",
                                justifyContent: "center",
                                width: 22,
                                height: 20,
                                borderRadius: 5,
                                borderWidth: 1,
                                borderColor: pinned
                                  ? withAlpha(theme.colors.accent, 0.55)
                                  : withAlpha(theme.colors.border, 0.7),
                                backgroundColor: pinned
                                  ? withAlpha(theme.colors.accent, pressed ? 0.28 : 0.18)
                                  : pressed
                                    ? theme.colors.surface2
                                    : "transparent",
                              })}
                            >
                              <Icon
                                name="Pin"
                                size={11}
                                color={pinned ? theme.colors.accent : theme.colors.foregroundMuted}
                              />
                            </Pressable>
                          </View>
                        </View>

                        <ProgressMeterBar
                          theme={theme}
                          ratio={ratio}
                          paceRatio={paceRatio}
                          color={color}
                          height={6}
                        />

                        <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 6 }}>
                          <Text numberOfLines={1} style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xxs }, TABULAR]}>
                            {formatResetCountdown(win.resetsAt, locale)}
                          </Text>
                          {runsOutLabel ? (
                            <Text numberOfLines={1} style={[{ color: theme.colors.statusDanger, fontSize: fs.xxs }, TABULAR]}>
                              {t(locale, "预计耗尽", "Runs out")} {runsOutLabel}
                            </Text>
                          ) : null}
                        </View>
                      </View>
                    );
                  }),
                )}
              </View>
              ) : null}
            </View>
          ))}
        </ScrollView>
      )}
    </View>
  );
}

function PinnedQuotasPopover({ theme, close, openScreen }: PluginPopoverProps) {
  const locale = useLocale();
  const fs = fontSizes(theme);
  return (
    <View style={{ flex: 1, minHeight: 0, padding: 14, gap: 10, backgroundColor: theme.colors.surface0 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Icon name="Gauge" size={15} color={theme.colors.accent} />
        <Text style={{ color: theme.colors.foreground, fontSize: fs.base, fontWeight: "700" }}>
          {t(locale, "模型 Token 额度", "Model Token Quotas")}
        </Text>
      </View>
      <QuotasPopoverBody theme={theme} locale={locale} close={close} openScreen={openScreen} />
    </View>
  );
}

function SidebarQuickPopover({ theme, close, openScreen }: PluginPopoverProps) {
  const locale = useLocale();
  const fs = fontSizes(theme);
  const [section, setSection] = useState<"pulse" | "quotas">("pulse");
  const { data, isPending, isError, error, refetch } = useSidebarSummary(true);

  return (
    <View style={{ flex: 1, minHeight: 0, padding: 14, gap: 10, backgroundColor: theme.colors.surface0 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <PillGroup
          theme={theme}
          compact
          value={section}
          onChange={setSection}
          options={[
            { value: "pulse", label: t(locale, "今日脉搏", "Today") },
            { value: "quotas", label: t(locale, "钉住额度", "Pin Quotas") },
          ]}
        />
        <Pressable
          accessibilityRole="button"
          hitSlop={6}
          onPress={() => {
            close();
            openScreen({ screenId: "lens", params: section === "quotas" ? { tab: "quotas" } : undefined });
          }}
        >
          <Text style={{ color: theme.colors.accent, fontSize: fs.xs, fontWeight: "600" }}>
            {t(locale, "打开 Usage Lens →", "Open Usage Lens →")}
          </Text>
        </Pressable>
      </View>

      {section === "quotas" ? (
        <QuotasPopoverBody theme={theme} locale={locale} close={close} openScreen={openScreen} />
      ) : isPending && !data ? (
        <View style={{ minHeight: 120, justifyContent: "center" }}>
          <Loading />
        </View>
      ) : isError && !data ? (
        <View style={{ gap: 8 }}>
          <Text style={{ color: theme.colors.statusDanger, fontSize: fs.xs }}>
            {error instanceof Error ? error.message : String(error)}
          </Text>
          <Pressable accessibilityRole="button" onPress={() => void refetch()}>
            <Text style={{ color: theme.colors.accent, fontSize: fs.xs, fontWeight: "600" }}>
              {t(locale, "重试", "Retry")}
            </Text>
          </Pressable>
        </View>
      ) : data ? (
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 8 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs }}>
              {t(locale, "今日有效 Work / 总计", "Today Work / Total")}
            </Text>
            <Text style={[{ color: theme.colors.foreground, fontSize: fs.xs, fontWeight: "700" }, TABULAR]}>
              {formatTokens(data.todayWorkTokens)} / {formatTokens(data.todayTotalTokens)}
            </Text>
          </View>
          <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs }}>
              {t(locale, "今日预估费用", "Today Est. Cost")}
            </Text>
            <Text style={[{ color: theme.colors.foreground, fontSize: fs.xs, fontWeight: "700" }, TABULAR]}>
              {formatUsd(data.todayCostUsd)}
            </Text>
          </View>
          <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs }}>
              {t(locale, "缓存命中率", "Cache Hit Rate")}
            </Text>
            <Text style={[{ color: theme.colors.statusSuccess, fontSize: fs.xs, fontWeight: "700" }, TABULAR]}>
              {formatPct(data.todayCacheHitRate)}
            </Text>
          </View>
          <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs }}>
              {t(locale, "首字速度 P50 / TPS", "P50 TTFT / TPS")}
            </Text>
            <Text style={[{ color: theme.colors.foreground, fontSize: fs.xs, fontWeight: "700" }, TABULAR]}>
              {formatMs(data.todayP50TtftMs)} · {formatTps(data.todayAvgTps)}
            </Text>
          </View>
          {data.topModelToday ? (
            <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs }}>
                {t(locale, "今日主力模型", "Top Model")}
              </Text>
              <Text numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: fs.xs, fontWeight: "600" }}>
                {shortModelName(data.topModelToday)}
              </Text>
            </View>
          ) : null}
          {data.monthlyBudgetPct != null ? (
            <View style={{ gap: 4, paddingTop: 4 }}>
              <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xs }, TABULAR]}>
                {t(locale, "月度预算已用", "Monthly Budget")}: {data.monthlyBudgetPct}%
              </Text>
              <ProgressMeterBar
                theme={theme}
                ratio={data.monthlyBudgetPct / 100}
                color={
                  data.monthlyBudgetPct >= 90
                    ? theme.colors.statusDanger
                    : data.monthlyBudgetPct >= 70
                      ? theme.colors.statusWarning
                      : theme.colors.accent
                }
              />
            </View>
          ) : null}

          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, paddingTop: 4 }}>
            {(
              [
                { tab: "quotas", label: t(locale, "剩余额度", "Quotas") },
                { tab: "models", label: t(locale, "模型用量", "Models") },
                { tab: "speed", label: t(locale, "首字速度", "TTFT") },
                { tab: "cache", label: t(locale, "缓存诊断", "Cache") },
                { tab: "tasks", label: t(locale, "任务 Token", "Tasks") },
              ] as const
            ).map((q) => (
              <Pressable
                key={q.tab}
                accessibilityRole="button"
                onPress={() => {
                  close();
                  openScreen({ screenId: "lens", params: { tab: q.tab } });
                }}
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
                <Text style={{ color: theme.colors.foreground, fontSize: fs.xs }}>{q.label}</Text>
              </Pressable>
            ))}
          </View>
        </ScrollView>
      ) : null}
    </View>
  );
}

function PinnedUncheckedSidebarItem({
  item,
  layout,
  theme,
  locale,
}: {
  item: PinnedUncheckedProvider;
  layout: "compact" | "rows";
  theme: Theme;
  locale: Locale;
}) {
  const fs = fontSizes(theme);
  const refresh = useRefreshProviderQuota();
  const toast = useToast();
  const triggerRefresh = () => {
    if (refresh.isPending) return;
    refresh.mutate(
      {
        ...(item.reportId ? { reportId: item.reportId } : {}),
        providerId: item.providerId,
        displayName: item.displayName,
      },
      {
        onSuccess: () =>
          toast.show(
            t(locale, `已刷新 ${item.displayName} 额度`, `Refreshed quotas for ${item.displayName}`),
            { variant: "success" },
          ),
        onError: (error) =>
          toast.show(
            t(
              locale,
              `${item.displayName} 额度刷新失败。${error.message}`,
              `Could not refresh ${item.displayName}. ${error.message}`,
            ),
            { variant: "error" },
          ),
      },
    );
  };

  const tooltip = t(
    locale,
    `${item.displayName} 尚未检查，点击直接刷新额度`,
    `${item.displayName} not checked yet — click to refresh quotas`,
  );

  if (layout === "rows") {
    return (
      <SidebarRow
        id={`pinned-unchecked-${item.key}`}
        icon={getStableProviderIcon(item.providerId)}
        label={item.displayName}
        onPress={triggerRefresh}
        trailing={
          refresh.isPending ? (
            <ActivityIndicator size="small" color={theme.colors.accent} />
          ) : (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              <Icon name="RefreshCw" size={11} color={theme.colors.accent} />
              <Text style={{ color: theme.colors.accent, fontSize: fs.xxs, fontWeight: "600" }}>
                {t(locale, "点击刷新", "Refresh")}
              </Text>
            </View>
          )
        }
      />
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={tooltip}
      accessibilityState={{ busy: refresh.isPending, disabled: refresh.isPending }}
      disabled={refresh.isPending}
      onPress={triggerRefresh}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 6,
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: 6,
        backgroundColor: pressed ? theme.colors.surface2 : "transparent",
        opacity: refresh.isPending ? 0.72 : 1,
      })}
    >
      <View
        ref={(element) => setHoverTitle(element, tooltip)}
        style={{ flexDirection: "row", alignItems: "center", gap: 5, flex: 1, minWidth: 0 }}
      >
        <ProviderIcon provider={item.providerId} size={14} color={theme.colors.foregroundMuted} />
        <Text
          numberOfLines={1}
          style={{ flex: 1, color: theme.colors.foregroundMuted, fontSize: fs.xs }}
        >
          {item.displayName} · {t(locale, "未刷新", "Not checked")}
        </Text>
      </View>
      {refresh.isPending ? (
        <ActivityIndicator size="small" color={theme.colors.accent} />
      ) : (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
          <Icon name="RefreshCw" size={11} color={theme.colors.accent} />
          <Text style={{ color: theme.colors.accent, fontSize: fs.xxs, fontWeight: "600" }}>
            {t(locale, "刷新", "Refresh")}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

export function StudioSidebarItem({
  theme,
  currentScreen,
  openScreen,
  openPopover,
}: PluginSidebarItemProps) {
  const locale = useLocale();
  const fs = fontSizes(theme);
  const { values: settings } = useStudioSettings();
  const { data } = useSidebarSummary(settings.showSidebarStats);
  const hasPinnedQuotas = settings.pinnedQuotaWindows.length > 0;
  const quotaQuery = useQuotaSnapshot(hasPinnedQuotas);
  const active = currentScreen?.screenId === "lens";

  const pinnedGroups = useMemo(
    () =>
      quotaQuery.data
        ? resolvePinnedQuotaItems(quotaQuery.data, settings.pinnedQuotaWindows)
        : [],
    [quotaQuery.data, settings.pinnedQuotaWindows],
  );
  const uncheckedPinned = useMemo(
    () =>
      quotaQuery.data
        ? resolvePinnedUncheckedProviders(quotaQuery.data, settings.pinnedQuotaWindows)
        : [],
    [quotaQuery.data, settings.pinnedQuotaWindows],
  );
  const { threeAcross, showPeriods, rows } = packPinnedQuotaRows(pinnedGroups);
  const quotaFontSize = fs.sm;

  const label = "Usage Lens";
  // Always keep a trailing trigger so users can open Quick Popover / Pin Quotas even if stats are hidden
  const trailing = (
    <Pressable
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={t(locale, "打开今日摘要与钉住额度弹窗", "Open today summary and pinned quotas")}
      onPress={() => openPopover(SidebarQuickPopover)}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      {settings.showSidebarStats && data ? (
        <Text
          style={[
            {
              color: data.activeTurnCount > 0 ? theme.colors.accent : theme.colors.foregroundMuted,
              fontSize: fs.xxs,
              fontWeight: "600",
            },
            TABULAR,
          ]}
        >
          {data.activeTurnCount > 0 ? "● " : ""}
          {formatTokens(data.todayWorkTokens)} · {formatUsd(data.todayCostUsd)}
        </Text>
      ) : null}
      <Icon name="ChevronRight" size={12} color={theme.colors.foregroundMuted} />
    </Pressable>
  );

  return (
    <>
      <SidebarRow
        id="lens"
        icon="Activity"
        label={label}
        active={active}
        trailing={trailing}
        onPress={() => openScreen({ screenId: "lens" })}
      />

      {pinnedGroups.length > 0 && settings.sidebarPinnedQuotaLayout === "compact" ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t(
            locale,
            "已钉住的模型 Token 额度，点击查看与管理",
            "Pinned model token quotas, press to inspect or manage",
          )}
          onPress={() => openPopover(PinnedQuotasPopover)}
          style={({ pressed }) => ({
            gap: 4,
            paddingHorizontal: 8,
            paddingVertical: 4,
            borderRadius: 6,
            backgroundColor: pressed ? theme.colors.surface2 : "transparent",
          })}
        >
          {rows.map((row) => (
            <View key={row[0]!.key} style={{ flexDirection: "row", columnGap: 8 }}>
              {row.map((cell) => (
                <View
                  key={cell.key}
                  style={{
                    flexDirection: "row",
                    alignItems: "flex-start",
                    gap: threeAcross ? 3 : 5,
                    minWidth: 0,
                    flex: cell.groups.length,
                  }}
                >
                  <View style={{ flexShrink: 0, marginTop: 1 }}>
                    {cell.sharedPool ? (
                      <View ref={(element) => setHoverTitle(element, CLAUDE_GPT_POOL_TITLE)}>
                        <Icon name="Layers" size={14} color={theme.colors.foregroundMuted} />
                      </View>
                    ) : (
                      <ProviderIcon provider={cell.providerId} size={14} color={theme.colors.foregroundMuted} />
                    )}
                  </View>
                  <View style={{ flex: 1, minWidth: 0, flexDirection: "row", columnGap: 6 }}>
                    {cell.groups.map((group, gIdx) => {
                      const titleHint = cell.sharedPool
                        ? CLAUDE_GPT_POOL_TITLE
                        : normalizePoolLabel(group.displayTitle);
                      return (
                        <View
                          key={group.key}
                          ref={(element) => setHoverTitle(element, `${titleHint} (${group.windows.map((w) => `${shortQuotaWindowTag(w)} ${formatCompactQuotaPct(w, settings.quotaDisplayMode)}`).join(" · ")})`)}
                          accessibilityLabel={titleHint}
                          style={{
                            flexDirection: "row",
                            flexWrap: threeAcross ? "nowrap" : "wrap",
                            flexShrink: 1,
                            minWidth: 0,
                            columnGap: threeAcross ? 3 : 6,
                            paddingLeft: gIdx > 0 ? 5 : 0,
                            borderLeftWidth: gIdx > 0 ? 1 : 0,
                            borderLeftColor: withAlpha(theme.colors.border, 0.8),
                          }}
                        >
                          {group.windows.map((win) => (
                            <Text
                              key={win.id}
                              style={[
                                { flexShrink: 0, color: compactQuotaColor(theme, win), fontSize: quotaFontSize, lineHeight: 16 },
                                TABULAR,
                              ]}
                            >
                              {formatCompactQuotaPct(win, settings.quotaDisplayMode)}
                              {showPeriods || pinnedGroups.length === 1 ? (
                                <Text style={{ color: theme.colors.foregroundMuted }}>{`\u00a0${shortQuotaWindowTag(win)}`}</Text>
                              ) : null}
                            </Text>
                          ))}
                        </View>
                      );
                    })}
                  </View>
                </View>
              ))}
              {/* Only pad partial trailing rows when multi-row grid is active (avoid squeezing a lone 1-item row) */}
              {rows.length > 1 && row.length === 1 && row[0]?.groups.length === 1 ? (
                <View style={{ flex: 1 }} />
              ) : null}
            </View>
          ))}
        </Pressable>
      ) : null}

      {pinnedGroups.length > 0 && settings.sidebarPinnedQuotaLayout === "rows"
        ? pinnedGroups.map((item) => (
            <SidebarRow
              key={item.key}
              id={`pinned-quota-${item.key}`}
              icon={getStableProviderIcon(item.providerId)}
              label={item.rowLabel}
              onPress={() => openPopover(PinnedQuotasPopover)}
              trailing={
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  {item.windows.map((win) => (
                    <Text
                      key={win.id}
                      style={[
                        {
                          color: compactQuotaColor(theme, win),
                          fontSize: fs.xxs,
                          fontWeight: "600",
                        },
                        TABULAR,
                      ]}
                    >
                      {shortQuotaWindowTag(win)} {formatCompactQuotaPct(win, settings.quotaDisplayMode)}
                    </Text>
                  ))}
                </View>
              }
            />
          ))
        : null}

      {uncheckedPinned.map((item) => (
        <PinnedUncheckedSidebarItem
          key={item.key}
          item={item}
          layout={settings.sidebarPinnedQuotaLayout}
          theme={theme}
          locale={locale}
        />
      ))}
    </>
  );
}

function ComposerTelemetryPopover({
  theme,
  agentId,
  close,
  openScreen,
}: PluginComposerPillPopoverProps) {
  const locale = useLocale();
  const fs = fontSizes(theme);
  const { data, isError, error, refetch } = useAgentTelemetry(agentId);

  return (
    <View style={{ flex: 1, minHeight: 0, padding: 14, gap: 10, backgroundColor: theme.colors.surface0 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <Text numberOfLines={1} style={{ flex: 1, color: theme.colors.foreground, fontSize: fs.sm, fontWeight: "700" }}>
          {data ? shortModelName(data.model) : t(locale, "会话遥测", "Session Telemetry")}
        </Text>
        <Pressable
          accessibilityRole="button"
          hitSlop={6}
          onPress={() => {
            close();
            openScreen({ screenId: "lens", params: { tab: "tasks" } });
          }}
        >
          <Text style={{ color: theme.colors.accent, fontSize: fs.xs, fontWeight: "600" }}>
            {t(locale, "详情 →", "Details →")}
          </Text>
        </Pressable>
      </View>

      {isError && !data ? (
        <View style={{ gap: 6 }}>
          <Text style={{ color: theme.colors.statusDanger, fontSize: fs.xs }}>
            {error instanceof Error ? error.message : String(error)}
          </Text>
          <Pressable accessibilityRole="button" onPress={() => void refetch()}>
            <Text style={{ color: theme.colors.accent, fontSize: fs.xs, fontWeight: "600" }}>
              {t(locale, "重试", "Retry")}
            </Text>
          </Pressable>
        </View>
      ) : data ? (
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 7 }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            <TagBadge theme={theme} label={`Work ${formatTokens(data.totals.workTokens)}`} color={theme.colors.accent} />
            <TagBadge theme={theme} label={formatUsd(data.totals.costUsd)} color={theme.colors.accent} />
            <TagBadge theme={theme} label={`${t(locale, "命中", "Hit")} ${formatPct(data.totals.cacheHitRate, 0)}`} color={theme.colors.statusSuccess} />
            <TagBadge theme={theme} label={`TTFT ${formatMs(data.speed.p50TtftMs)}`} />
          </View>
          {data.contextLimit && data.contextLimit > 0 ? (
            <View style={{ gap: 4 }}>
              <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xs }, TABULAR]}>
                {t(locale, "上下文窗口", "Context")}: {formatTokens(data.latestContextTokens)} / {formatTokens(data.contextLimit)} ({formatPct(data.latestContextTokens / data.contextLimit, 0)})
              </Text>
              <ProgressMeterBar
                theme={theme}
                ratio={data.latestContextTokens / data.contextLimit}
                color={theme.colors.accent}
              />
            </View>
          ) : null}
          <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xs }, TABULAR]}>
            {t(locale, "平均生成速度", "Avg Speed")}: {formatTps(data.speed.avgTps)} · {data.totals.requests} {t(locale, "轮", "turns")} · {t(locale, "缓存失效", "Busts")}: {data.cacheBustCount}
          </Text>
        </ScrollView>
      ) : (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs }}>
          {t(locale, "等待本会话产生首轮数据…", "Waiting for first turn telemetry…")}
        </Text>
      )}
    </View>
  );
}

export function StudioComposerPill({ agentId, openPopover }: PluginComposerPillItemProps) {
  const locale = useLocale();
  const { values: settings } = useStudioSettings();
  const { data } = useAgentTelemetry(settings.showComposerPill ? agentId : "");

  if (!settings.showComposerPill || !data || data.totals.requests === 0) {
    return null;
  }

  const label = `${formatPct(data.totals.cacheHitRate, 0)} · ${formatMs(data.speed.p50TtftMs)} · ${formatTokens(data.totals.workTokens)}`;
  return (
    <ComposerPill
      icon="Zap"
      label={label}
      title={t(locale, "查看当前会话 Token / 缓存 / 首字速度", "Inspect session tokens, cache & TTFT")}
      onPress={() => openPopover(ComposerTelemetryPopover)}
    />
  );
}

export function StudioWorkspaceRowBadge({ workspaceId }: PluginWorkspaceRowBadgeItemProps) {
  const { values: settings } = useStudioSettings();
  const { data } = useWorkspaceBadges(settings.showWorkspaceBadge);

  if (!settings.showWorkspaceBadge || !data) return null;
  const entry = data[workspaceId];
  if (!entry || entry.workTokens <= 0) return null;

  return (
    <WorkspaceRowBadge
      icon="Activity"
      label={`${formatTokens(entry.workTokens)} · ${formatUsd(entry.costUsd)}`}
      tone="muted"
    />
  );
}
