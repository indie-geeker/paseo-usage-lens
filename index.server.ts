import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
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
} from "./shared/contracts";
import { UsageStudioService } from "./server/service";

export default function contribute(server: PluginServerContext) {
  const settingsHandle = server.registerSettings(lensSettings);
  const service = new UsageStudioService(settingsHandle, server.notifications);
  void service.start();

  // RPC handlers
  server.handle(getDashboardReportRpc, (input, ctx) =>
    service.getDashboardReport(input, ctx.paseo),
  );
  server.handle(getQuotaSnapshotRpc, (_input, ctx) => service.getQuotaSnapshot(ctx.paseo));
  server.handle(refreshProviderQuotaRpc, (input) =>
    service.refreshProviderQuota(input),
  );
  server.handle(getSidebarSummaryRpc, (_input, ctx) => service.getSidebarSummary(ctx.paseo));
  server.handle(getWorkspaceTelemetryRpc, (input, ctx) =>
    service.getWorkspaceTelemetry(input.workspaceId, input.range, ctx.paseo),
  );
  server.handle(getAgentTelemetryRpc, (input, ctx) =>
    service.getAgentTelemetry(input.agentId, ctx.paseo),
  );
  server.handle(getWorkspaceBadgesRpc, (_input, ctx) => service.getWorkspaceBadges(ctx.paseo));
  server.handle(triggerRefreshRpc, (input) =>
    service.refresh(input.fullRescan, input.refreshRates),
  );
  server.handle(exportReportRpc, (input, ctx) =>
    service.exportReport(input.format, input.query, ctx.paseo),
  );
  server.handle(getStorageStatsRpc, () => service.getStorageStats());
  server.handle(clearHistoryRpc, (input) => service.clearHistory(input));
  server.handle(resetHistoryCutoffRpc, (input) =>
    service.resetHistoryCutoff(input.provider, input.rescan),
  );

  // Real-time event stream for live TTFT & turn updates
  server.handle(livePulseSubscription, (_input, ctx) => {
    const unsub = service.subscribePulse((event) => {
      if (!ctx.signal.aborted) {
        void ctx.push(event);
      }
    });
    return () => {
      unsub();
    };
  });

  // Paseo lifecycle hooks (modern addHook API)
  const offTurnBefore = server.addHook("agent.turn.before", async (payload, ctx) => {
    await service.live.onTurnBefore(payload.agent, payload.turnId, ctx.paseo);
  });

  const offTurnAfter = server.addHook("agent.turn.after", async (payload, ctx) => {
    await service.live.onTurnAfter(payload.agent, payload.turnId, payload.outcome, ctx.paseo);
    service.invalidateLiveData();
    service.scheduleDebouncedScan();
  });

  const offAgentClosed = server.addHook("agent.close.after", async (payload) => {
    service.live.onAgentClosed(payload.agent.id);
  });

  return () => {
    offTurnBefore();
    offTurnAfter();
    offAgentClosed();
    service.stop();
  };
}
