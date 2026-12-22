import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import { ActivityIndicator, Pressable, Text } from "react-native";
import type { QuotaProviderCard } from "../shared/contracts";
import { t, type Locale } from "../shared/format";
import { withAlpha } from "../shared/palette";
import { fontSizes, type Theme } from "./charts";
import { useRefreshProviderQuota } from "./hooks";

export type QuotaRefreshState = ReturnType<typeof useRefreshProviderQuota>;

export function QuotaProviderRefreshButton({
  provider,
  theme,
  locale,
  label,
  refreshState,
}: {
  provider: Pick<QuotaProviderCard, "providerId" | "displayName"> & { reportId?: string | null };
  theme: Theme;
  locale: Locale;
  label?: string;
  refreshState?: QuotaRefreshState;
}) {
  const localRefresh = useRefreshProviderQuota();
  const refresh = refreshState ?? localRefresh;
  const toast = useToast();
  const fs = fontSizes(theme);
  const { reportId, providerId, displayName } = provider;

  const handlePress = () => {
    if (refresh.isPending) return;
    refresh.mutate(
      { ...(reportId ? { reportId } : {}), providerId, displayName },
      {
        onSuccess: () =>
          toast.show(
            t(locale, `已刷新 ${displayName} 额度`, `Refreshed quotas for ${displayName}`),
            { variant: "success" },
          ),
        onError: (error) =>
          toast.show(
            t(
              locale,
              `${displayName} 额度刷新失败。${error.message}`,
              `Could not refresh ${displayName}. ${error.message}`,
            ),
            { variant: "error" },
          ),
      },
    );
  };

  if (label) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t(locale, `刷新 ${displayName} 额度`, `Refresh quotas for ${displayName}`)}
        accessibilityState={{ busy: refresh.isPending, disabled: refresh.isPending }}
        disabled={refresh.isPending}
        hitSlop={4}
        onPress={handlePress}
        style={({ pressed }) => ({
          flexDirection: "row",
          alignItems: "center",
          gap: 5,
          paddingHorizontal: 10,
          paddingVertical: 5,
          borderRadius: 7,
          borderWidth: 1,
          borderColor: withAlpha(theme.colors.accent, 0.55),
          backgroundColor: withAlpha(theme.colors.accent, pressed ? 0.24 : 0.14),
          opacity: refresh.isPending ? 0.72 : 1,
        })}
      >
        {refresh.isPending ? (
          <ActivityIndicator size="small" color={theme.colors.accent} />
        ) : (
          <Icon name="RefreshCw" size={12} color={theme.colors.accent} />
        )}
        <Text style={{ color: theme.colors.accent, fontSize: fs.xs, fontWeight: "600" }}>
          {refresh.isPending ? t(locale, "刷新中…", "Refreshing…") : label}
        </Text>
      </Pressable>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t(locale, `刷新 ${displayName} 额度`, `Refresh quotas for ${displayName}`)}
      accessibilityState={{ busy: refresh.isPending, disabled: refresh.isPending }}
      disabled={refresh.isPending}
      hitSlop={4}
      onPress={handlePress}
      style={({ pressed }) => ({
        width: 24,
        height: 24,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 6,
        backgroundColor: pressed ? theme.colors.surface2 : "transparent",
      })}
    >
      {refresh.isPending ? (
        <ActivityIndicator size="small" color={theme.colors.accent} />
      ) : (
        <Icon name="RefreshCw" size={14} color={theme.colors.foregroundMuted} />
      )}
    </Pressable>
  );
}
