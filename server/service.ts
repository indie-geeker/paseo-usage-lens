import type { PluginNotifications, PluginSettings } from "@getpaseo/plugin/server";
import {
  PROVIDER_IDS,
  PROVIDER_LABELS,
  StudioSettingsSchema,
  type AgentTelemetry,
  type ClearHistoryInput,
  type ClearHistoryResult,
  type DashboardQuery,
  type DashboardReport,
  type DatePreset,
  type LivePulseEvent,
  type QuotaSnapshot,
  type ScanSourceStatus,
  type SidebarSummary,
  type StorageStats,
  type StudioSettings,
  type WorkspaceBadgeMap,
  type WorkspaceTelemetry,
} from "../shared/contracts";
import { formatDateIso, formatUsd } from "../shared/format";
import {
  buildAgentTelemetry,
  buildDashboardReport,
  buildSidebarSummary,
  buildWorkspaceBadges,
  buildWorkspaceTelemetry,
  enrichCalls,
  formatExportReport,
  type EnrichedCall,
} from "./aggregator";
import { LiveTelemetryCollector } from "./live-telemetry";
import { PaseoBridge, type PaseoServerApi, type PaseoTopologySnapshot } from "./paseo-bridge";
import { PricingStore } from "./pricing-store";
import { runAllScanners } from "./scanners";
import type { ScanErrorItem } from "./scanners/types";
import { StudioStore } from "./sqlite";

const DEFAULT_SETTINGS: StudioSettings = StudioSettingsSchema.parse({});
const ENRICHED_CACHE_TTL_MS = 60_000;

const EMPTY_TOPOLOGY: PaseoTopologySnapshot = {
  fetchedAt: 0,
  workspacesById: new Map(),
  workspacesByDir: new Map(),
  agentsById: new Map(),
  agentsBySessionId: new Map(),
  historicalTimingsByAgent: new Map(),
  compactionTimestampsByAgent: new Map(),
  switchTimestampsByAgent: new Map(),
};

export class UsageStudioService {
  readonly store: StudioStore;
  readonly pricing: PricingStore;
  readonly bridge: PaseoBridge;
  readonly live: LiveTelemetryCollector;

  private settings: StudioSettings = DEFAULT_SETTINGS;
  private stopped = false;
  private scanning = false;
  private scanProgress = { done: 0, total: 0 };
  private scanPromise: Promise<{ scannedFiles: number; durationMs: number }> | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private intervalTimer: ReturnType<typeof setInterval> | null = null;
  private lastScanErrors = new Map<string, ScanErrorItem[]>();
  private enrichedCache: { builtAt: number; calls: EnrichedCall[] } | null = null;
  private enrichedInflight: Promise<{ calls: EnrichedCall[]; topology: PaseoTopologySnapshot }> | null = null;
  private readyPromise: Promise<void> | null = null;
  private lastBudgetNotifiedDay = "";

  private readonly settingsHandle: PluginSettings<typeof StudioSettingsSchema> | null;
  private readonly notifications: PluginNotifications | null;
  private settingsUnsub: (() => void) | null = null;

  constructor(
    settingsHandle: PluginSettings<typeof StudioSettingsSchema> | null,
    notifications: PluginNotifications | null,
    storePath?: string,
    ratesCachePath?: string,
  ) {
    this.settingsHandle = settingsHandle;
    this.notifications = notifications;
    this.store = new StudioStore(storePath);
    this.pricing = new PricingStore(ratesCachePath);
    this.bridge = new PaseoBridge();
    this.live = new LiveTelemetryCollector(this.store);
  }

  start(): Promise<void> {
    if (this.readyPromise) return this.readyPromise;
    this.readyPromise = this.init().catch(() => {
      /* keep service operable with defaults */
    });
    return this.readyPromise;
  }

  private async init(): Promise<void> {
    this.store.open();
    if (this.settingsHandle) {
      try {
        const state = await this.settingsHandle.read();
        if (this.stopped) return;
        if (state.status === "ready") this.applySettings(state.values);
      } catch {
        /* defaults apply */
      }
      if (this.stopped) return;
      this.settingsUnsub = this.settingsHandle.subscribe((state) => {
        if (state.status === "ready") this.applySettings(state.values);
      });
    }
    if (this.stopped) return;

    // Trigger initial async scan + rate table refresh without blocking startup
    void this.pricing.ensureFresh(this.settings.fetchLiteLlmRates).then(() => {
      if (this.stopped) return;
      this.enrichedCache = null;
      this.live.emit({ kind: "rates_updated", ts: Date.now() });
    });
    void this.refresh(false, false);
    this.scheduleAutoRefresh();
  }

  private async ensureReady(): Promise<void> {
    if (this.readyPromise) await this.readyPromise;
    else this.store.open();
  }

  stop(): void {
    this.stopped = true;
    if (this.settingsUnsub) {
      try {
        this.settingsUnsub();
      } catch {
        /* ignore */
      }
      this.settingsUnsub = null;
    }
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.intervalTimer) {
      clearInterval(this.intervalTimer);
      this.intervalTimer = null;
    }
    this.live.cleanupAll();
    this.store.close();
  }

  private applySettings(next: StudioSettings): void {
    const prevAuto = this.settings.autoRefreshMinutes;
    this.settings = next;
    this.live.setEnabled(next.liveTelemetryEnabled);
    this.enrichedCache = null;
    // Clear stale scan errors for providers the user turned off
    const enabledSet = new Set(
      next.enabledProviders.length > 0 ? next.enabledProviders : PROVIDER_IDS,
    );
    for (const pid of [...this.lastScanErrors.keys()]) {
      if (!enabledSet.has(pid)) this.lastScanErrors.delete(pid);
    }
    if (prevAuto !== next.autoRefreshMinutes) {
      this.scheduleAutoRefresh();
    }
  }

  private scheduleAutoRefresh(): void {
    if (this.intervalTimer) {
      clearInterval(this.intervalTimer);
      this.intervalTimer = null;
    }
    if (this.settings.autoRefreshMinutes > 0 && !this.stopped) {
      this.intervalTimer = setInterval(
        () => {
          void this.refresh(false, false);
        },
        this.settings.autoRefreshMinutes * 60_000,
      );
    }
  }

  invalidateLiveData(): void {
    this.enrichedCache = null;
    this.bridge.invalidateTopology();
  }

  scheduleDebouncedScan(): void {
    this.invalidateLiveData();
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.refresh(false, false);
    }, 2500);
  }

  async refresh(
    fullRescan = false,
    refreshRates = false,
  ): Promise<{ ok: boolean; scannedFiles: number; durationMs: number }> {
    await this.ensureReady();
    if (refreshRates) {
      await this.pricing.ensureFresh(true, true);
      this.enrichedCache = null;
      this.live.emit({ kind: "rates_updated", ts: Date.now() });
    }
    if (this.scanPromise && !fullRescan) {
      const res = await this.scanPromise;
      return { ok: true, ...res };
    }

    const run = async (): Promise<{ scannedFiles: number; durationMs: number }> => {
      const started = Date.now();
      this.scanning = true;
      if (fullRescan) this.store.clearCheckpoints();
      try {
        const enabled =
          this.settings.enabledProviders.length > 0
            ? this.settings.enabledProviders
            : [...PROVIDER_IDS];
        const results = await runAllScanners(
          {
            store: this.store,
            env: process.env,
            fullRescan,
            shouldStop: () => this.stopped,
            onProgress: (done, total) => {
              this.scanProgress = { done, total };
              this.live.emit({
                kind: "scan_progress",
                ts: Date.now(),
                scanProgress: { scanning: true, done, total },
              });
            },
          },
          enabled,
        );
        let files = 0;
        for (const r of results) {
          files += r.filesScanned;
          this.lastScanErrors.set(r.provider, r.errors);
        }
        if (this.settings.archiveRetentionDays > 0) {
          this.store.pruneOldArchive(this.settings.archiveRetentionDays);
        }
        this.invalidateLiveData();
        return { scannedFiles: files, durationMs: Date.now() - started };
      } finally {
        this.scanning = false;
        this.live.emit({
          kind: "scan_progress",
          ts: Date.now(),
          scanProgress: { scanning: false, ...this.scanProgress },
        });
        this.live.emit({ kind: "telemetry_updated", ts: Date.now() });
      }
    };

    this.scanPromise = run().finally(() => {
      this.scanPromise = null;
    });
    const out = await this.scanPromise;
    return { ok: true, ...out };
  }

  private enabledProviderSet(): Set<string> | null {
    if (this.settings.enabledProviders.length === 0) return null;
    if (this.settings.enabledProviders.length >= PROVIDER_IDS.length) {
      const allOn = PROVIDER_IDS.every((p) => this.settings.enabledProviders.includes(p));
      if (allOn) return null;
    }
    return new Set(this.settings.enabledProviders);
  }

  private async getEnrichedAll(paseo: PaseoServerApi | null): Promise<{
    calls: EnrichedCall[];
    topology: PaseoTopologySnapshot;
  }> {
    await this.ensureReady();
    const now = Date.now();
    if (this.enrichedCache && now - this.enrichedCache.builtAt < ENRICHED_CACHE_TTL_MS) {
      const topology = await this.bridge.getTopology(paseo);
      return { calls: this.enrichedCache.calls, topology };
    }
    if (this.enrichedInflight) {
      return this.enrichedInflight;
    }

    const work = (async () => {
      const topology = await this.bridge.getTopology(paseo);
      const builtAt = Date.now();
      const fromMs = builtAt - 365 * 5 * 86_400_000;
      const enabledSet = this.enabledProviderSet();
      const rawCalls = this.store.queryAllCallsSince(fromMs);
      const filteredCalls = enabledSet
        ? rawCalls.filter((c) => enabledSet.has(c.provider))
        : rawCalls;
      const liveTurns = this.store.queryLiveTurns(fromMs, builtAt + 60_000);
      const calls = enrichCalls(
        filteredCalls,
        liveTurns,
        topology,
        this.settings,
        this.pricing.current().rates,
      );
      this.enrichedCache = { builtAt, calls };
      void this.maybeSendBudgetAlert(calls, builtAt);
      return { calls, topology };
    })().finally(() => {
      if (this.enrichedInflight === work) this.enrichedInflight = null;
    });

    this.enrichedInflight = work;
    return work;
  }

  private async maybeSendBudgetAlert(calls: readonly EnrichedCall[], now: number): Promise<void> {
    if (!this.notifications || this.settings.monthlyBudgetUsd <= 0) return;
    const todayIso = formatDateIso(now);
    if (this.lastBudgetNotifiedDay === todayIso) return;
    const mStart = new Date(now);
    mStart.setDate(1);
    mStart.setHours(0, 0, 0, 0);
    const mtdCost = calls
      .filter((c) => c.ts >= mStart.getTime())
      .reduce((s, c) => s + c.costUsd, 0);
    const pct = (mtdCost / this.settings.monthlyBudgetUsd) * 100;
    if (pct >= this.settings.budgetAlertPct) {
      this.lastBudgetNotifiedDay = todayIso;
      try {
        await this.notifications.send({
          title: "Usage Lens: Monthly budget threshold reached",
          body: `Month-to-date spend is ${formatUsd(mtdCost)} (${pct.toFixed(0)}% of ${formatUsd(this.settings.monthlyBudgetUsd)} budget).`,
          key: `usage-lens-budget-${todayIso}`,
        });
      } catch {
        /* ignore notification error */
      }
    }
  }

  private buildSourcesStatus(): ScanSourceStatus[] {
    const counts = this.store.getProviderRecordCounts();
    const enabledSet = new Set(
      this.settings.enabledProviders.length > 0 ? this.settings.enabledProviders : PROVIDER_IDS,
    );
    return PROVIDER_IDS.map((provider) => {
      const c = counts[provider];
      return {
        provider,
        label: PROVIDER_LABELS[provider] ?? provider,
        enabled: enabledSet.has(provider),
        filesScanned: c?.files ?? 0,
        recordsStored: c?.records ?? 0,
        lastScanAt: c?.lastScanAt ?? null,
        errors: enabledSet.has(provider) ? this.lastScanErrors.get(provider) ?? [] : [],
      };
    });
  }

  async getDashboardReport(query: DashboardQuery, paseo: PaseoServerApi | null): Promise<DashboardReport> {
    const emptyQuotas: QuotaSnapshot = { fetchedAt: new Date().toISOString(), providers: [] };
    const [{ calls, topology }, quotas] = await Promise.all([
      this.getEnrichedAll(paseo),
      query.includeQuotas === false
        ? Promise.resolve(emptyQuotas)
        : this.bridge.readQuotaSnapshot(paseo),
    ]);
    const rateSnap = this.pricing.current();
    return buildDashboardReport({
      query,
      allCalls: calls,
      topology,
      settings: this.settings,
      externalRates: rateSnap.rates,
      rateTableStatus: {
        source: rateSnap.source,
        fetchedAt: rateSnap.fetchedAt,
        modelCount: Object.keys(rateSnap.rates).length,
      },
      scanning: this.scanning,
      scanProgress: this.scanProgress,
      liveActiveTurns: this.live.getActiveTurns(),
      quotas,
      sources: this.buildSourcesStatus(),
    });
  }

  async getQuotaSnapshot(paseo: PaseoServerApi | null): Promise<QuotaSnapshot> {
    await this.ensureReady();
    return this.bridge.readQuotaSnapshot(paseo);
  }

  async refreshProviderQuota(input: {
    reportId?: string;
    providerId: string;
    displayName: string;
  }) {
    await this.ensureReady();
    return this.bridge.refreshProviderQuota(input);
  }

  /**
   * Fast SQLite-pushed path for the always-mounted 25s sidebar heartbeat:
   * reads only today/month-to-date rows directly without scanning 3y history or paseo.db.
   */
  async getSidebarSummary(_paseo: PaseoServerApi | null): Promise<SidebarSummary> {
    await this.ensureReady();
    const now = Date.now();
    if (this.enrichedCache && now - this.enrichedCache.builtAt < ENRICHED_CACHE_TTL_MS) {
      return buildSidebarSummary(
        this.enrichedCache.calls,
        this.settings,
        this.live.getActiveTurns().length,
        this.scanning,
        now,
      );
    }

    const startOfDay = new Date(now);
    startOfDay.setHours(0, 0, 0, 0);
    let sinceMs = startOfDay.getTime();
    if (this.settings.monthlyBudgetUsd > 0) {
      const startOfMonth = new Date(now);
      startOfMonth.setDate(1);
      startOfMonth.setHours(0, 0, 0, 0);
      sinceMs = Math.min(sinceMs, startOfMonth.getTime());
    }

    const enabledSet = this.enabledProviderSet();
    const rawRecent = this.store.queryAllCallsSince(sinceMs);
    const filteredRecent = enabledSet
      ? rawRecent.filter((c) => enabledSet.has(c.provider))
      : rawRecent;
    const liveRecent = this.store.queryLiveTurnsSince(sinceMs);
    const calls = enrichCalls(
      filteredRecent,
      liveRecent,
      EMPTY_TOPOLOGY,
      this.settings,
      this.pricing.current().rates,
    );
    void this.maybeSendBudgetAlert(calls, now);
    return buildSidebarSummary(
      calls,
      this.settings,
      this.live.getActiveTurns().length,
      this.scanning,
      now,
    );
  }

  async getWorkspaceTelemetry(
    workspaceId: string,
    range: DatePreset,
    paseo: PaseoServerApi | null,
  ): Promise<WorkspaceTelemetry> {
    const { calls, topology } = await this.getEnrichedAll(paseo);
    return buildWorkspaceTelemetry(
      workspaceId,
      range,
      calls,
      topology,
      this.live.getActiveTurns(),
    );
  }

  async getAgentTelemetry(agentId: string, paseo: PaseoServerApi | null): Promise<AgentTelemetry> {
    const { calls, topology } = await this.getEnrichedAll(paseo);
    return buildAgentTelemetry(agentId, calls, topology, this.live.getActiveTurns());
  }

  async getWorkspaceBadges(paseo: PaseoServerApi | null): Promise<WorkspaceBadgeMap> {
    const { calls } = await this.getEnrichedAll(paseo);
    return buildWorkspaceBadges(calls);
  }

  async exportReport(
    format: "csv" | "json" | "markdown",
    query: DashboardQuery,
    paseo: PaseoServerApi | null,
  ) {
    const report = await this.getDashboardReport({ ...query, includeQuotas: false }, paseo);
    return formatExportReport(format, report);
  }

  async getStorageStats(): Promise<StorageStats> {
    await this.ensureReady();
    const raw = this.store.getStorageStats();
    return {
      ...raw,
      byProvider: raw.byProvider.map((p) => ({
        ...p,
        label: PROVIDER_LABELS[p.provider] ?? p.provider,
      })),
    };
  }

  async clearHistory(input: ClearHistoryInput, now = Date.now()): Promise<ClearHistoryResult> {
    await this.ensureReady();
    // Wait for any in-flight scan to avoid concurrent writes/vacuum contention
    if (this.scanPromise) {
      try {
        await this.scanPromise;
      } catch {
        /* ignore */
      }
    }

    const DAY_MS = 86_400_000;
    let beforeMs: number | null;
    switch (input.scope) {
      case "all":
        beforeMs = null;
        break;
      case "older_than_7d":
        beforeMs = now - 7 * DAY_MS;
        break;
      case "older_than_30d":
        beforeMs = now - 30 * DAY_MS;
        break;
      case "older_than_90d":
        beforeMs = now - 90 * DAY_MS;
        break;
      case "older_than_180d":
        beforeMs = now - 180 * DAY_MS;
        break;
      case "older_than_365d":
        beforeMs = now - 365 * DAY_MS;
        break;
      case "before_date":
        if (
          typeof input.beforeMs !== "number" ||
          !Number.isFinite(input.beforeMs) ||
          input.beforeMs <= 0
        ) {
          throw new Error("A valid cutoff date is required when clearing before a specific date.");
        }
        beforeMs = input.beforeMs;
        break;
    }

    const providerFilter =
      input.provider && input.provider !== "all" ? input.provider : null;
    const res = this.store.clearHistory({
      beforeMs,
      provider: providerFilter,
      preventReimport: input.preventReimport,
      vacuum: input.vacuum,
      now,
    });

    this.lastBudgetNotifiedDay = "";
    if (providerFilter) {
      this.lastScanErrors.delete(providerFilter);
    } else {
      this.lastScanErrors.clear();
    }
    this.invalidateLiveData();
    this.live.emit({ kind: "telemetry_updated", ts: Date.now() });

    return {
      ok: true,
      deletedCalls: res.deletedCalls,
      deletedLiveTurns: res.deletedLiveTurns,
      cutoffAppliedMs: res.cutoffAppliedMs,
      storage: await this.getStorageStats(),
    };
  }

  async resetHistoryCutoff(
    provider?: string,
    rescan = true,
  ): Promise<{ ok: boolean; storage: StorageStats }> {
    await this.ensureReady();
    if (this.scanPromise) {
      try {
        await this.scanPromise;
      } catch {
        /* ignore */
      }
    }
    this.store.resetHistoryCutoff(provider);
    this.invalidateLiveData();
    if (rescan) {
      await this.refresh(true, false);
    } else {
      this.live.emit({ kind: "telemetry_updated", ts: Date.now() });
    }
    return { ok: true, storage: await this.getStorageStats() };
  }

  subscribePulse(listener: (event: LivePulseEvent) => void): () => void {
    return this.live.subscribe(listener);
  }
}
