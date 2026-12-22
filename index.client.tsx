import type { PluginClientContext } from "@getpaseo/plugin/client";
import {
  StudioComposerPill,
  StudioSidebarItem,
  StudioWorkspaceRowBadge,
} from "./client/ambient";
import {
  AgentUsagePanel,
  UsageQuotasPanel,
  WorkspaceUsagePanel,
} from "./client/panels";
import { UsageLensScreen } from "./client/screen";
import { StudioSettingsScreen } from "./client/settings";

export default function contribute(client: PluginClientContext) {
  const cleanups: (() => void)[] = [];

  cleanups.push(
    client.addScreen({
      id: "lens",
      title: "Usage Lens",
      Component: UsageLensScreen,
    }),
  );

  cleanups.push(
    client.addSidebarFooterItem({
      id: "lens",
      title: "Usage Lens",
      Component: StudioSidebarItem,
    }),
  );

  cleanups.push(
    client.addWorkspacePanel({
      id: "usage-quotas",
      title: "Usage Quotas",
      icon: "Gauge",
      locations: ["explorer", "workspace"],
      minWidth: 320,
      Component: UsageQuotasPanel,
    }),
  );

  cleanups.push(
    client.addWorkspacePanel({
      id: "workspace-usage",
      title: "Task Usage",
      icon: "Activity",
      locations: ["explorer", "workspace"],
      minWidth: 320,
      Component: WorkspaceUsagePanel,
    }),
  );

  cleanups.push(
    client.addAgentPanel({
      id: "agent-usage",
      title: "Agent Telemetry",
      icon: "Zap",
      locations: ["explorer", "workspace"],
      minWidth: 320,
      Component: AgentUsagePanel,
    }),
  );

  cleanups.push(
    client.addComposerPillItem({
      id: "session-telemetry",
      title: "Usage Lens Telemetry",
      Component: StudioComposerPill,
    }),
  );

  cleanups.push(
    client.addWorkspaceRowBadgeItem({
      id: "workspace-token-badge",
      title: "Usage Lens Token Badge",
      icon: "Activity",
      Component: StudioWorkspaceRowBadge,
    }),
  );

  cleanups.push(
    client.addSettingsScreen({
      id: "settings",
      title: "Usage Lens",
      icon: "SlidersHorizontal",
      Component: StudioSettingsScreen,
    }),
  );

  cleanups.push(
    client.addAction({
      id: "open-lens",
      title: "Open Usage Lens",
      icon: "Activity",
      context: "global",
      run({ openScreen }) {
        openScreen({ screenId: "lens" });
      },
    }),
  );

  cleanups.push(
    client.addKeybinding({
      action: "open-lens",
      combo: "Mod+Shift+U",
    }),
  );

  cleanups.push(
    client.addCommandCenterItem({
      id: "open-lens",
      action: "open-lens",
      keywords: [
        "usage",
        "lens",
        "quota",
        "quotas",
        "token",
        "tokens",
        "ttft",
        "speed",
        "cache",
        "cost",
        "用量",
        "剩余额度",
        "首字速度",
        "缓存命中",
        "任务",
      ],
    }),
  );

  cleanups.push(
    client.addCommandCenterItem({
      id: "open-usage-quotas",
      title: "Open Usage Quotas in Explorer",
      icon: "Gauge",
      context: "workspace",
      keywords: ["usage", "lens", "quota", "limit", "remaining", "5h", "weekly", "额度", "剩余"],
      onSelect({ workspaceLayout }) {
        workspaceLayout.open({ panelId: "usage-quotas" }, { placement: { type: "explorer" } });
      },
    }),
  );

  cleanups.push(
    client.addCommandCenterItem({
      id: "open-workspace-usage",
      title: "Open Task Usage in Explorer",
      icon: "Activity",
      context: "workspace",
      keywords: ["usage", "lens", "task", "tokens", "explorer", "用量", "任务"],
      onSelect({ workspaceLayout }) {
        workspaceLayout.open({ panelId: "workspace-usage" }, { placement: { type: "explorer" } });
      },
    }),
  );

  cleanups.push(
    client.addCommandCenterItem({
      id: "open-agent-telemetry",
      title: "Inspect Agent TTFT & Token Telemetry",
      icon: "Zap",
      context: "agent",
      keywords: ["ttft", "tps", "cache", "context", "agent", "首字速度", "诊断"],
      onSelect({ workspaceLayout, agent }) {
        workspaceLayout.open(
          { panelId: "agent-usage", params: { agentId: agent.id } },
          { placement: { type: "explorer" } },
        );
      },
    }),
  );

  cleanups.push(
    client.addSlashCommand({
      name: "usage-lens",
      description: "Open Usage Lens dashboard, unified quotas, or current task telemetry",
      argumentHint: "[overview|quotas|models|speed|cache|tasks|rhythm|panel|quota-panel]",
      context: "workspace",
      onSubmit({ args, openScreen, workspaceLayout }) {
        const arg = args.trim().toLowerCase();
        if (arg === "panel" || arg === "task") {
          workspaceLayout.open({ panelId: "workspace-usage" }, { placement: { type: "explorer" } });
          return;
        }
        if (arg === "quota-panel") {
          workspaceLayout.open({ panelId: "usage-quotas" }, { placement: { type: "explorer" } });
          return;
        }
        const tab =
          arg === "quotas" ||
          arg === "quota" ||
          arg === "models" ||
          arg === "speed" ||
          arg === "cache" ||
          arg === "tasks" ||
          arg === "rhythm"
            ? arg === "quota"
              ? "quotas"
              : arg
            : "overview";
        openScreen({ screenId: "lens", params: { tab } });
      },
    }),
  );

  return () => {
    for (const cleanup of cleanups) {
      try {
        cleanup();
      } catch {
        /* ignore during host teardown */
      }
    }
  };
}
