import { useRpc, useSettings, useSubscription } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  StudioSettingsSchema,
  clearHistoryRpc,
  exportReportRpc,
  getAgentTelemetryRpc,
  getDashboardReportRpc,
  getQuotaSnapshotRpc,
  getSidebarSummaryRpc,
  getStorageStatsRpc,
  getWorkspaceBadgesRpc,
  getWorkspaceTelemetryRpc,
  lensSettings,
  livePulseSubscription,
  refreshProviderQuotaRpc,
  resetHistoryCutoffRpc,
  triggerRefreshRpc,
  type ClearHistoryInput,
  type DashboardQuery,
  type DashboardReport,
  type DatePreset,
  type LiveActiveTurn,
  type LivePulseEvent,
  type QuotaDisplayMode,
  type QuotaGroup,
  type QuotaProviderCard,
  type QuotaSnapshot,
  type SidebarPinnedQuotaLayout,
  type StorageStats,
  type StudioSettings,
} from "../shared/contracts";
import { t, type Locale } from "../shared/format";
import {
  isQuotaWindowPinned,
  toggleQuotaGroupPin,
  toggleQuotaWindowPin,
} from "../shared/quotas";

const DEFAULT_SETTINGS: StudioSettings = StudioSettingsSchema.parse({});
const ROOT_KEY = "paseo-usage-lens";
const QUOTAS_QUERY_KEY = [ROOT_KEY, "quotas"] as const;

type OptimisticListener = () => void;
let optimisticPatch: Partial<StudioSettings> | null = null;
let optimisticSeq = 0;
let settingsSaveChain: Promise<void> = Promise.resolve();
const optimisticListeners = new Set<OptimisticListener>();

// Shared cross-surface invalidation throttle so multiple mounted panels don't cause query storms
let lastPulseInvalidateAt = 0;

function emitOptimistic(next: Partial<StudioSettings> | null): void {
  optimisticPatch = next;
  for (const listener of optimisticListeners) {
    listener();
  }
}

function subscribeOptimistic(listener: OptimisticListener): () => void {
  optimisticListeners.add(listener);
  return () => {
    optimisticListeners.delete(listener);
  };
}

export function useStudioSettings() {
  const state = useSettings(lensSettings);
  const optimistic = useSyncExternalStore(
    subscribeOptimistic,
    () => optimisticPatch,
    () => null,
  );
  const baseValues: StudioSettings = state.status === "ready" ? state.values : DEFAULT_SETTINGS;
  const values: StudioSettings = useMemo(
    () => (optimistic ? { ...baseValues, ...optimistic } : baseValues),
    [baseValues, optimistic],
  );
  return { state, values };
}

export function usePatchStudioSettings() {
  const { state, values } = useStudioSettings();
  const stateRef = useRef(state);
  stateRef.current = state;

  const patch = useCallback(
    (
      updater:
        | Partial<StudioSettings>
        | ((current: StudioSettings) => Partial<StudioSettings>),
    ): Promise<boolean> => {
      const curState = stateRef.current;
      if (curState.status !== "ready") return Promise.resolve(false);

      const currentValues: StudioSettings = optimisticPatch
        ? { ...curState.values, ...optimisticPatch }
        : curState.values;
      const partial = typeof updater === "function" ? updater(currentValues) : updater;
      const seq = ++optimisticSeq;
      emitOptimistic({ ...(optimisticPatch ?? {}), ...partial });

      const resultPromise = new Promise<boolean>((resolve) => {
        settingsSaveChain = settingsSaveChain.then(async () => {
          let ok = false;
          try {
            const latest = stateRef.current;
            if (latest.status !== "ready") return;
            const toSave: StudioSettings = optimisticPatch
              ? { ...latest.values, ...optimisticPatch }
              : { ...latest.values, ...partial };
            const prevRevision = latest.revision;
            ok = await latest.save(toSave, prevRevision);
            if (!ok) {
              await latest.reload();
              // Wait up to 400ms for React stateRef to observe the reloaded revision
              const deadline = Date.now() + 400;
              while (Date.now() < deadline) {
                const cur = stateRef.current;
                if (cur.status === "ready" && cur.revision !== prevRevision) break;
                await new Promise((r) => setTimeout(r, 40));
              }
              const refreshed = stateRef.current;
              if (refreshed.status === "ready") {
                const retryValues: StudioSettings = optimisticPatch
                  ? { ...refreshed.values, ...optimisticPatch }
                  : { ...refreshed.values, ...partial };
                ok = await refreshed.save(retryValues, refreshed.revision);
              }
            }
          } catch {
            ok = false;
          } finally {
            if (optimisticSeq === seq) {
              emitOptimistic(null);
            }
            resolve(ok);
          }
        });
      });

      return resultPromise;
    },
    [],
  );

  return { state, values, patch };
}

export function useLocale(): Locale {
  const { values } = useStudioSettings();
  return useMemo(() => {
    if (values.language === "zh") return "zh";
    if (values.language === "en") return "en";
    try {
      const sys = Intl.DateTimeFormat().resolvedOptions().locale.toLowerCase();
      return sys.startsWith("zh") ? "zh" : "en";
    } catch {
      return "en";
    }
  }, [values.language]);
}

export function useQuotaPinning() {
  const { state, values, patch } = usePatchStudioSettings();
  const toast = useToast();
  const locale = useLocale();
  const pinnedKeys = values.pinnedQuotaWindows;

  const patchWithFeedback = useCallback(
    async (
      updater:
        | Partial<StudioSettings>
        | ((current: StudioSettings) => Partial<StudioSettings>),
    ) => {
      const ok = await patch(updater);
      if (!ok) {
        toast.error(t(locale, "保存钉住设置失败，请稍后重试", "Failed to save quota pin settings"));
      }
      return ok;
    },
    [patch, toast, locale],
  );

  const isWindowPinned = useCallback(
    (provider: Pick<QuotaProviderCard, "id" | "providerId">, windowId: string) =>
      isQuotaWindowPinned(pinnedKeys, provider, windowId),
    [pinnedKeys],
  );

  const toggleWindow = useCallback(
    (provider: Pick<QuotaProviderCard, "id" | "providerId">, windowId: string) =>
      patchWithFeedback((cur) => ({
        pinnedQuotaWindows: toggleQuotaWindowPin(cur.pinnedQuotaWindows, provider, windowId),
      })),
    [patchWithFeedback],
  );

  const toggleGroup = useCallback(
    (provider: Pick<QuotaProviderCard, "id" | "providerId">, group: Pick<QuotaGroup, "windows">) =>
      patchWithFeedback((cur) => ({
        pinnedQuotaWindows: toggleQuotaGroupPin(cur.pinnedQuotaWindows, provider, group),
      })),
    [patchWithFeedback],
  );

  const clearAllPins = useCallback(
    () => patchWithFeedback({ pinnedQuotaWindows: [] }),
    [patchWithFeedback],
  );

  const setQuotaDisplayMode = useCallback(
    (quotaDisplayMode: QuotaDisplayMode) => patchWithFeedback({ quotaDisplayMode }),
    [patchWithFeedback],
  );

  const setSidebarLayout = useCallback(
    (sidebarPinnedQuotaLayout: SidebarPinnedQuotaLayout) =>
      patchWithFeedback({ sidebarPinnedQuotaLayout }),
    [patchWithFeedback],
  );

  return {
    ready: state.status === "ready",
    pinnedKeys,
    quotaDisplayMode: values.quotaDisplayMode,
    sidebarLayout: values.sidebarPinnedQuotaLayout,
    isWindowPinned,
    toggleWindow,
    toggleGroup,
    clearAllPins,
    setQuotaDisplayMode,
    setSidebarLayout,
  };
}

export function useLivePulse(onPulse?: (event: LivePulseEvent) => void) {
  const queryClient = useQueryClient();
  const [liveTurns, setLiveTurns] = useState<LiveActiveTurn[]>([]);
  const [scanState, setScanState] = useState<{ scanning: boolean; done: number; total: number } | null>(
    null,
  );

  const subInput = useMemo(() => ({}), []);
  const handleEvent = useCallback(
    (event: LivePulseEvent) => {
      if (event.activeTurns) setLiveTurns(event.activeTurns);
      if (event.scanProgress) setScanState(event.scanProgress);
      if (event.kind === "telemetry_updated" || event.kind === "rates_updated") {
        const now = Date.now();
        if (now - lastPulseInvalidateAt >= 600) {
          lastPulseInvalidateAt = now;
          // Targeted invalidation: never needlessly wipe native provider quotas on every turn
          void queryClient.invalidateQueries({ queryKey: [ROOT_KEY, "report"] });
          void queryClient.invalidateQueries({ queryKey: [ROOT_KEY, "sidebar"] });
          void queryClient.invalidateQueries({ queryKey: [ROOT_KEY, "badges"] });
          void queryClient.invalidateQueries({ queryKey: [ROOT_KEY, "storage-stats"] });
          if (event.workspaceId) {
            void queryClient.invalidateQueries({
              queryKey: [ROOT_KEY, "workspace", event.workspaceId],
            });
          } else {
            void queryClient.invalidateQueries({ queryKey: [ROOT_KEY, "workspace"] });
          }
          if (event.agentId) {
            void queryClient.invalidateQueries({
              queryKey: [ROOT_KEY, "agent", event.agentId],
            });
          } else {
            void queryClient.invalidateQueries({ queryKey: [ROOT_KEY, "agent"] });
          }
        }
      }
      onPulse?.(event);
    },
    [queryClient, onPulse],
  );

  const state = useSubscription(livePulseSubscription, subInput, handleEvent);
  return { state, liveTurns, scanState };
}

export function useDashboardReport(query: DashboardQuery, enabled = true) {
  const invoke = useRpc(getDashboardReportRpc);
  return useQuery({
    queryKey: [ROOT_KEY, "report", query],
    queryFn: () => invoke(query),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 10_000,
    refetchInterval: enabled ? 30_000 : false,
  });
}

export function useQuotaSnapshot(enabled = true) {
  const invoke = useRpc(getQuotaSnapshotRpc);
  return useQuery({
    queryKey: QUOTAS_QUERY_KEY,
    queryFn: () => invoke({}),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
    refetchInterval: enabled ? 45_000 : false,
  });
}

export function useRefreshProviderQuota() {
  const invoke = useRpc(refreshProviderQuotaRpc);
  const cache = useQueryClient();
  return useMutation({
    mutationFn: (provider: { reportId?: string; providerId: string; displayName: string }) =>
      invoke(provider),
    onSuccess: async (updated, requested) => {
      await cache.cancelQueries({ queryKey: QUOTAS_QUERY_KEY, exact: true });
      const matches = (provider: QuotaProviderCard): boolean => {
        if (provider.id === updated.id) return true;
        if (provider.reportId && updated.reportId && provider.reportId === updated.reportId) {
          return true;
        }
        if (
          requested.reportId &&
          (provider.reportId === requested.reportId || provider.id === requested.reportId)
        ) {
          return true;
        }
        return (
          provider.providerId === requested.providerId &&
          provider.displayName === requested.displayName
        );
      };
      const mergeProvider = (snapshot: QuotaSnapshot | undefined): QuotaSnapshot | undefined => {
        if (!snapshot) return snapshot;
        let replaced = false;
        const nextProviders = snapshot.providers.map((provider) => {
          if (!replaced && matches(provider)) {
            replaced = true;
            return updated;
          }
          return provider;
        });
        return {
          ...snapshot,
          fetchedAt: updated.fetchedAt ?? snapshot.fetchedAt,
          providers: replaced ? nextProviders : [...nextProviders, updated],
        };
      };
      cache.setQueryData<QuotaSnapshot>(QUOTAS_QUERY_KEY, mergeProvider);
      // Keep any cached DashboardReport quotas strip synchronized immediately too
      cache.setQueriesData<DashboardReport>({ queryKey: [ROOT_KEY, "report"] }, (report) => {
        if (!report) return report;
        const nextQuotas = mergeProvider(report.quotas);
        return nextQuotas ? { ...report, quotas: nextQuotas } : report;
      });
    },
  });
}

export function useSidebarSummary(enabled = true) {
  const invoke = useRpc(getSidebarSummaryRpc);
  return useQuery({
    queryKey: [ROOT_KEY, "sidebar"],
    queryFn: () => invoke({}),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
    refetchInterval: enabled ? 25_000 : false,
  });
}

export function useWorkspaceTelemetry(workspaceId: string, range: DatePreset = "all") {
  const invoke = useRpc(getWorkspaceTelemetryRpc);
  return useQuery({
    queryKey: [ROOT_KEY, "workspace", workspaceId, range],
    queryFn: () => invoke({ workspaceId, range }),
    enabled: Boolean(workspaceId),
    placeholderData: keepPreviousData,
    staleTime: 8_000,
    refetchInterval: Boolean(workspaceId) ? 20_000 : false,
  });
}

export function useAgentTelemetry(agentId: string) {
  const invoke = useRpc(getAgentTelemetryRpc);
  return useQuery({
    queryKey: [ROOT_KEY, "agent", agentId],
    queryFn: () => invoke({ agentId }),
    enabled: Boolean(agentId),
    placeholderData: keepPreviousData,
    staleTime: 5_000,
    refetchInterval: Boolean(agentId) ? 15_000 : false,
  });
}

export function useWorkspaceBadges(enabled: boolean) {
  const invoke = useRpc(getWorkspaceBadgesRpc);
  return useQuery({
    queryKey: [ROOT_KEY, "badges"],
    queryFn: () => invoke({}),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    refetchInterval: enabled ? 60_000 : false,
  });
}

export function useRefreshMutation() {
  const invoke = useRpc(triggerRefreshRpc);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (opts: { fullRescan?: boolean; refreshRates?: boolean }) =>
      invoke({
        fullRescan: Boolean(opts.fullRescan),
        refreshRates: Boolean(opts.refreshRates),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [ROOT_KEY, "report"] });
      void queryClient.invalidateQueries({ queryKey: [ROOT_KEY, "sidebar"] });
      void queryClient.invalidateQueries({ queryKey: [ROOT_KEY, "workspace"] });
      void queryClient.invalidateQueries({ queryKey: [ROOT_KEY, "agent"] });
      void queryClient.invalidateQueries({ queryKey: [ROOT_KEY, "badges"] });
      void queryClient.invalidateQueries({ queryKey: [ROOT_KEY, "storage-stats"] });
    },
  });
}

export function useStorageStats(enabled = true) {
  const invoke = useRpc(getStorageStatsRpc);
  return useQuery({
    queryKey: [ROOT_KEY, "storage-stats"],
    queryFn: () => invoke({}),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 10_000,
  });
}

export function useClearHistoryMutation() {
  const invoke = useRpc(clearHistoryRpc);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ClearHistoryInput) => invoke(input),
    onSuccess: (res) => {
      queryClient.setQueryData<StorageStats>([ROOT_KEY, "storage-stats"], res.storage);
      void queryClient.invalidateQueries({ queryKey: [ROOT_KEY, "report"] });
      void queryClient.invalidateQueries({ queryKey: [ROOT_KEY, "sidebar"] });
      void queryClient.invalidateQueries({ queryKey: [ROOT_KEY, "workspace"] });
      void queryClient.invalidateQueries({ queryKey: [ROOT_KEY, "agent"] });
      void queryClient.invalidateQueries({ queryKey: [ROOT_KEY, "badges"] });
    },
  });
}

export function useResetHistoryCutoffMutation() {
  const invoke = useRpc(resetHistoryCutoffRpc);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (opts: { provider?: string; rescan?: boolean }) =>
      invoke({ provider: opts.provider, rescan: opts.rescan ?? true }),
    onSuccess: (res) => {
      queryClient.setQueryData<StorageStats>([ROOT_KEY, "storage-stats"], res.storage);
      void queryClient.invalidateQueries({ queryKey: [ROOT_KEY, "report"] });
      void queryClient.invalidateQueries({ queryKey: [ROOT_KEY, "sidebar"] });
      void queryClient.invalidateQueries({ queryKey: [ROOT_KEY, "workspace"] });
      void queryClient.invalidateQueries({ queryKey: [ROOT_KEY, "agent"] });
      void queryClient.invalidateQueries({ queryKey: [ROOT_KEY, "badges"] });
    },
  });
}

export function useExportMutation() {
  const invoke = useRpc(exportReportRpc);
  return useMutation({
    mutationFn: (input: { format: "csv" | "json" | "markdown"; query: DashboardQuery }) =>
      invoke(input),
  });
}
