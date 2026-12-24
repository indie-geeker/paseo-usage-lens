import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import {
  Icon,
  Modal,
  ScrollView,
  SettingsAction,
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
  TextInput,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  PROVIDER_IDS,
  PROVIDER_LABELS,
  type ClearHistoryScope,
  type CustomModelPrice,
  type StudioSettings,
} from "../shared/contracts";
import {
  formatBytes,
  formatDateIso,
  formatDateTimeShort,
  parseFlexibleDateMs,
  t,
} from "../shared/format";
import { withAlpha } from "../shared/palette";
import { normalizeModelKey } from "../shared/pricing";
import { fontSizes, TABULAR } from "./charts";
import {
  useClearHistoryMutation,
  useLocale,
  usePatchStudioSettings,
  useRefreshMutation,
  useResetHistoryCutoffMutation,
  useStorageStats,
} from "./hooks";

export function StudioSettingsScreen({ theme, layout }: PluginSurfaceProps) {
  const locale = useLocale();
  const fs = fontSizes(theme);
  const toast = useToast();
  const { state, values, patch: patchSettings } = usePatchStudioSettings();
  const refreshMut = useRefreshMutation();
  const storageQuery = useStorageStats();
  const clearHistoryMut = useClearHistoryMutation();
  const resetCutoffMut = useResetHistoryCutoffMutation();

  const [clearScope, setClearScope] = useState<ClearHistoryScope>("older_than_30d");
  const [clearProvider, setClearProvider] = useState<string>("all");
  const [clearBeforeDate, setClearBeforeDate] = useState("");
  const [preventReimport, setPreventReimport] = useState(true);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  const storage = storageQuery.data;

  const providerCleanupOptions = useMemo(() => {
    const countMap = new Map<string, number>();
    for (const p of storage?.byProvider ?? []) {
      countMap.set(p.provider, p.calls + p.liveTurns);
    }
    const orderedIds: string[] = [...PROVIDER_IDS];
    for (const p of storage?.byProvider ?? []) {
      if (!orderedIds.includes(p.provider)) orderedIds.push(p.provider);
    }
    return [
      {
        label: t(locale, "全部数据源", "All sources"),
        value: "all",
      },
      ...orderedIds.map((pid) => {
        const base = PROVIDER_LABELS[pid] ?? pid;
        const cnt = countMap.get(pid) ?? 0;
        return {
          label: cnt > 0 ? `${base} (${cnt.toLocaleString()})` : base,
          value: pid,
        };
      }),
    ];
  }, [storage?.byProvider, locale]);

  const activeCutoffsSummary = useMemo(() => {
    if (!storage) return null;
    const parts: string[] = [];
    if (storage.globalCutoffMs != null) {
      parts.push(
        t(
          locale,
          `全局 ${formatDateTimeShort(storage.globalCutoffMs)}`,
          `Global ${formatDateTimeShort(storage.globalCutoffMs)}`,
        ),
      );
    }
    for (const [pid, ts] of Object.entries(storage.providerCutoffsMs)) {
      parts.push(`${PROVIDER_LABELS[pid] ?? pid} ${formatDateTimeShort(ts)}`);
    }
    return parts.length > 0 ? parts.join(" · ") : null;
  }, [storage, locale]);

  const clearScopeLabel = useMemo(() => {
    switch (clearScope) {
      case "all":
        return t(locale, "全部历史统计数据", "All historical stats");
      case "older_than_7d":
        return t(locale, "7 天前的数据", "Older than 7 days");
      case "older_than_30d":
        return t(locale, "30 天前的数据", "Older than 30 days");
      case "older_than_90d":
        return t(locale, "90 天前的数据", "Older than 90 days");
      case "older_than_180d":
        return t(locale, "180 天前的数据", "Older than 180 days");
      case "older_than_365d":
        return t(locale, "365 天前的数据", "Older than 365 days");
      case "before_date":
        return t(
          locale,
          `${clearBeforeDate.trim() || "指定日期"} 之前的数据`,
          `Before ${clearBeforeDate.trim() || "selected date"}`,
        );
    }
  }, [clearScope, clearBeforeDate, locale]);

  const openClearConfirm = () => {
    if (clearScope === "before_date") {
      const parsed = parseFlexibleDateMs(clearBeforeDate, false);
      if (!Number.isFinite(parsed)) {
        toast.error(
          t(
            locale,
            "请输入有效的截止日期，例如 2026-12-01",
            "Enter a valid cutoff date (e.g. 2026-12-01)",
          ),
        );
        return;
      }
    }
    setConfirmClearOpen(true);
  };

  const executeClearHistory = () => {
    let beforeMs: number | undefined;
    if (clearScope === "before_date") {
      const parsed = parseFlexibleDateMs(clearBeforeDate, false);
      if (!Number.isFinite(parsed)) {
        toast.error(
          t(
            locale,
            "请输入有效的截止日期，例如 2026-12-01",
            "Enter a valid cutoff date (e.g. 2026-12-01)",
          ),
        );
        setConfirmClearOpen(false);
        return;
      }
      beforeMs = parsed;
    }

    void clearHistoryMut
      .mutateAsync({
        scope: clearScope,
        beforeMs,
        provider: clearProvider === "all" ? undefined : clearProvider,
        preventReimport,
        vacuum: true,
      })
      .then((res) => {
        setConfirmClearOpen(false);
        const totalDeleted = res.deletedCalls + res.deletedLiveTurns;
        if (totalDeleted === 0) {
          toast.show(
            t(
              locale,
              res.cutoffAppliedMs != null
                ? "没有匹配的历史记录可删除（已更新防重导基线）"
                : "没有匹配的历史记录可删除",
              res.cutoffAppliedMs != null
                ? "No matching records to delete (re-import cutoff updated)"
                : "No matching records to delete",
            ),
            { variant: "info" },
          );
        } else {
          toast.show(
            t(
              locale,
              `已清理 ${res.deletedCalls.toLocaleString()} 条调用记录与 ${res.deletedLiveTurns.toLocaleString()} 条实时遥测`,
              `Cleared ${res.deletedCalls.toLocaleString()} call records and ${res.deletedLiveTurns.toLocaleString()} live turns`,
            ),
            { variant: "success" },
          );
        }
      })
      .catch((err) => {
        toast.error(err instanceof Error ? err.message : String(err));
      });
  };

  const [budgetDraft, setBudgetDraft] = useState(String(values.monthlyBudgetUsd || ""));
  const [alertPctDraft, setAlertPctDraft] = useState(String(values.budgetAlertPct));
  const syncedReadyRef = useRef(false);

  // Sync draft text fields once settings transition from "loading" to "ready"
  useEffect(() => {
    if (state.status === "ready" && !syncedReadyRef.current) {
      syncedReadyRef.current = true;
      setBudgetDraft(values.monthlyBudgetUsd > 0 ? String(values.monthlyBudgetUsd) : "");
      setAlertPctDraft(String(values.budgetAlertPct));
    }
  }, [state.status, values.monthlyBudgetUsd, values.budgetAlertPct]);

  const [newModel, setNewModel] = useState("");
  const [newMapTo, setNewMapTo] = useState("");
  const [newIn, setNewIn] = useState("");
  const [newOut, setNewOut] = useState("");
  const [newCr, setNewCr] = useState("");
  const [newCw, setNewCw] = useState("");

  const patch = async (
    updater:
      | Partial<StudioSettings>
      | ((current: StudioSettings) => Partial<StudioSettings>),
  ) => {
    const ok = await patchSettings(updater);
    if (!ok) {
      toast.error(t(locale, "保存设置失败，请重试", "Failed to save settings"));
    }
    return ok;
  };

  const toggleProvider = (pid: string) => {
    void patch((cur) => {
      const next = new Set(cur.enabledProviders);
      if (next.has(pid)) next.delete(pid);
      else next.add(pid);
      return { enabledProviders: [...next] };
    });
  };

  const saveBudget = () => {
    const trimmed = budgetDraft.trim();
    const n = trimmed === "" ? 0 : Number(trimmed);
    if (!Number.isFinite(n) || n < 0 || n > 1_000_000) {
      toast.error(t(locale, "请输入 0 到 1,000,000 之间的有效金额", "Enter a valid amount between 0 and 1,000,000"));
      return;
    }
    void patch({ monthlyBudgetUsd: n }).then((ok) => {
      if (ok) toast.show(t(locale, "已更新月度预算", "Budget saved"), { variant: "success" });
    });
  };

  const saveAlertPct = () => {
    const n = Number(alertPctDraft.trim());
    if (!Number.isFinite(n) || n < 0 || n > 200) {
      toast.error(t(locale, "请输入 0 到 200 之间的百分比阈值", "Enter a valid percentage between 0 and 200"));
      return;
    }
    void patch({ budgetAlertPct: n }).then((ok) => {
      if (ok) toast.show(t(locale, "已更新预警阈值", "Alert threshold saved"), { variant: "success" });
    });
  };

  const addCustomPrice = () => {
    const model = newModel.trim();
    if (!model) {
      toast.error(t(locale, "请输入模型 ID 或前缀", "Enter a model ID or prefix"));
      return;
    }
    const mapTo = newMapTo.trim() || undefined;
    if (mapTo && normalizeModelKey(mapTo) === normalizeModelKey(model)) {
      toast.error(t(locale, "别名不能映射到自身", "Alias cannot map to itself"));
      return;
    }
    const parseOpt = (s: string, fieldName: string): { ok: true; value: number | undefined } | { ok: false } => {
      const trimmed = s.trim();
      if (trimmed === "") return { ok: true, value: undefined };
      const n = Number(trimmed);
      if (!Number.isFinite(n) || n < 0 || n > 50_000) {
        toast.error(t(locale, `${fieldName} 单价需在 0–50,000 之间`, `${fieldName} rate must be 0–50,000`));
        return { ok: false };
      }
      return { ok: true, value: n };
    };
    const rIn = parseOpt(newIn, "Input");
    const rOut = parseOpt(newOut, "Output");
    const rCr = parseOpt(newCr, "Cache Read");
    const rCw = parseOpt(newCw, "Cache Write");
    if (!rIn.ok || !rOut.ok || !rCr.ok || !rCw.ok) return;

    const item: CustomModelPrice = {
      model,
      mapTo,
      input: rIn.value,
      output: rOut.value,
      cacheRead: rCr.value,
      cacheWrite: rCw.value,
    };
    void patch((cur) => ({
      customPrices: [...cur.customPrices.filter((p) => p.model !== model), item],
    })).then((ok) => {
      if (!ok) return;
      setNewModel("");
      setNewMapTo("");
      setNewIn("");
      setNewOut("");
      setNewCr("");
      setNewCw("");
      toast.show(t(locale, `已保存 ${model} 定价规则`, `Saved custom rate for ${model}`), {
        variant: "success",
      });
    });
  };

  const removeCustomPrice = (model: string) => {
    void patch((cur) => ({
      customPrices: cur.customPrices.filter((p) => p.model !== model),
    }));
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.colors.surface0 }}
      contentContainerStyle={{
        padding: layout.compact ? 14 : 24,
        gap: 16,
        maxWidth: 820,
        width: "100%",
        alignSelf: "center",
      }}
    >
      {state.status === "invalid" ? (
        <SettingsSection title={t(locale, "配置异常", "Settings Recovery")}>
          <SettingsCard>
            <SettingsAction
              label={t(locale, "当前保存的插件配置格式无效", "Saved plugin settings are invalid")}
              hint={state.error}
              actionLabel={t(locale, "恢复默认设置", "Reset Defaults")}
              onPress={() => {
                void state.reset().then((ok) => {
                  if (ok) {
                    toast.show(t(locale, "已恢复默认设置", "Settings reset to defaults"), {
                      variant: "success",
                    });
                  }
                });
              }}
            />
          </SettingsCard>
        </SettingsSection>
      ) : null}

      <SettingsSection title={t(locale, "通用与默认视图", "General & Defaults")}>
        <SettingsCard>
          <SettingsSelect
            label={t(locale, "界面语言", "Language")}
            value={values.language}
            options={[
              { label: t(locale, "跟随系统", "System Auto"), value: "auto" },
              { label: "简体中文", value: "zh" },
              { label: "English", value: "en" },
            ]}
            onValueChange={(language) => void patch({ language })}
          />
          <SettingsSelect
            label={t(locale, "默认日期范围", "Default Date Range")}
            value={values.defaultRange}
            options={[
              { label: t(locale, "今日", "Today"), value: "today" },
              { label: t(locale, "近 24 小时", "Last 24h"), value: "24h" },
              { label: t(locale, "近 7 天", "Last 7 days"), value: "7d" },
              { label: t(locale, "近 30 天", "Last 30 days"), value: "30d" },
              { label: t(locale, "本月", "Month to date"), value: "month" },
              { label: t(locale, "全部历史", "All time"), value: "all" },
            ]}
            onValueChange={(defaultRange) => void patch({ defaultRange })}
          />
          <SettingsSelect
            label={t(locale, "默认趋势粒度", "Default Trend Granularity")}
            value={values.defaultGranularity}
            options={[
              { label: t(locale, "自动适配", "Auto"), value: "auto" },
              { label: t(locale, "按小时", "Hour"), value: "hour" },
              { label: t(locale, "按天", "Day"), value: "day" },
              { label: t(locale, "按周", "Week"), value: "week" },
              { label: t(locale, "按月", "Month"), value: "month" },
            ]}
            onValueChange={(defaultGranularity) => void patch({ defaultGranularity })}
          />
          <SettingsSelect
            label={t(locale, "默认度量镜头", "Default Metric Lens")}
            value={values.defaultMetric}
            options={[
              { label: t(locale, "有效工作 Token (Work)", "Work Tokens (Input + Output)"), value: "work" },
              { label: t(locale, "全部 Token (Total)", "Total Tokens (incl. Cache)"), value: "total" },
              { label: t(locale, "缓存 Token (Cached)", "Cached Tokens"), value: "cached" },
              { label: t(locale, "预估费用 (Cost)", "Estimated Cost (USD)"), value: "cost" },
              { label: t(locale, "请求次数 (Requests)", "Requests"), value: "requests" },
            ]}
            onValueChange={(defaultMetric) => void patch({ defaultMetric })}
          />
          <SettingsSelect
            label={t(locale, "剩余额度面板默认显示", "Default Quota Display")}
            value={values.quotaDisplayMode}
            options={[
              { label: t(locale, "剩余额度百分比 (Remaining %)", "Remaining %"), value: "remaining" },
              { label: t(locale, "已用额度百分比 (Used %)", "Used %"), value: "used" },
            ]}
            onValueChange={(quotaDisplayMode) => void patch({ quotaDisplayMode })}
          />
          <SettingsSelect
            label={t(locale, "首字速度 (TTFT) 默认口径", "Default TTFT Speed Mode")}
            value={values.speedMode}
            options={[
              { label: t(locale, "实时精确 + 历史推算双轨", "All (Exact Live + Historical Est)"), value: "all" },
              { label: t(locale, "仅实时精确样本", "Exact Live Samples Only"), value: "exact" },
            ]}
            onValueChange={(speedMode) => void patch({ speedMode })}
          />
          <SettingsSelect
            label={t(locale, "后台定时增量扫描", "Background Refresh Interval")}
            value={String(values.autoRefreshMinutes)}
            options={[
              { label: t(locale, "关闭", "Off"), value: "0" },
              { label: t(locale, "每 5 分钟", "Every 5 min"), value: "5" },
              { label: t(locale, "每 10 分钟", "Every 10 min"), value: "10" },
              { label: t(locale, "每 30 分钟", "Every 30 min"), value: "30" },
              { label: t(locale, "每 60 分钟", "Every 60 min"), value: "60" },
            ]}
            onValueChange={(v) => void patch({ autoRefreshMinutes: Number(v) })}
          />
          <SettingsSelect
            label={t(locale, "防清理归档保留期", "Purge-Proof Archive Retention")}
            hint={t(locale, "源 CLI 清理旧日志后，本地 SQLite 仍保留的统计历史时长", "How long scanned stats survive after CLI logs expire")}
            value={String(values.archiveRetentionDays)}
            options={[
              { label: t(locale, "永久保留", "Unlimited"), value: "0" },
              { label: t(locale, "30 天", "30 days"), value: "30" },
              { label: t(locale, "90 天", "90 days"), value: "90" },
              { label: t(locale, "180 天", "180 days"), value: "180" },
              { label: t(locale, "365 天", "365 days"), value: "365" },
            ]}
            onValueChange={(v) => void patch({ archiveRetentionDays: Number(v) })}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t(locale, "实时遥测与界面嵌入点", "Live Telemetry & UI Surfaces")}>
        <SettingsCard>
          <SettingsSwitch
            label={t(locale, "启用实时 TTFT / TPS 流式遥测", "Real-Time TTFT / TPS Telemetry")}
            hint={t(locale, "通过 Paseo 回合钩子与时间线流精确测量首字速度、首正文时间与净吞吐", "Uses Paseo turn hooks and timeline stream for exact ms TTFT/TPS")}
            value={values.liveTelemetryEnabled}
            onValueChange={(liveTelemetryEnabled) => void patch({ liveTelemetryEnabled })}
          />
          <SettingsSwitch
            label={t(locale, "侧边栏显示今日实时摘要", "Sidebar Today Summary")}
            value={values.showSidebarStats}
            onValueChange={(showSidebarStats) => void patch({ showSidebarStats })}
          />
          <SettingsSelect
            label={t(locale, "侧边栏钉住额度样式 (Usage Lens 下方)", "Sidebar Pinned Quotas Layout")}
            hint={t(
              locale,
              "在 Quotas 视图或侧边栏弹窗中点击 📌 可钉住指定模型额度",
              "Pin model quota windows in Quotas view or the sidebar popover",
            )}
            value={values.sidebarPinnedQuotaLayout}
            options={[
              { label: t(locale, "自动排列", "Automatic"), value: "compact" },
              { label: t(locale, "按模型分行显示", "Per-Model Rows"), value: "rows" },
            ]}
            onValueChange={(sidebarPinnedQuotaLayout) => void patch({ sidebarPinnedQuotaLayout })}
          />
          {values.pinnedQuotaWindows.length > 0 ? (
            <SettingsAction
              label={t(
                locale,
                `已钉住 ${values.pinnedQuotaWindows.length} 个模型额度窗口`,
                `${values.pinnedQuotaWindows.length} pinned model quota window(s)`,
              )}
              actionLabel={t(locale, "清空全部", "Clear All")}
              onPress={() => {
                void patch({ pinnedQuotaWindows: [] }).then((ok) => {
                  if (ok) {
                    toast.show(t(locale, "已清空侧边栏钉住额度", "Cleared pinned quotas"), {
                      variant: "success",
                    });
                  }
                });
              }}
            />
          ) : null}
          <SettingsSwitch
            label={t(locale, "聊天输入框上方显示微胶囊 (Composer Pill)", "Show Composer Telemetry Pill")}
            hint={t(locale, "在活跃对话上方显示本会话缓存命中、TTFT 与 Token 用量胶囊", "Shows compact cache/TTFT/token pill above agent composer")}
            value={values.showComposerPill}
            onValueChange={(showComposerPill) => void patch({ showComposerPill })}
          />
          <SettingsSwitch
            label={t(locale, "工作区列表显示 Token/费用角标", "Show Workspace Row Token Badge")}
            hint={t(locale, "在左侧每个 Workspace 标题下方展示轻量累计 Token 与费用", "Displays subtle token & cost badge under each sidebar workspace")}
            value={values.showWorkspaceBadge}
            onValueChange={(showWorkspaceBadge) => void patch({ showWorkspaceBadge })}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t(locale, "月度预算与动态费率", "Budget & Model Pricing")}>
        <SettingsCard>
          <SettingsRow
            label={t(locale, "月度预算上限 (USD，0 为不设限)", "Monthly Budget (USD, 0 = off)")}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <TextInput
                value={budgetDraft}
                onChangeText={setBudgetDraft}
                keyboardType="numeric"
                placeholder="100"
                placeholderTextColor={theme.colors.foregroundMuted}
                style={[
                  {
                    width: 100,
                    backgroundColor: theme.colors.surface0,
                    color: theme.colors.foreground,
                    borderColor: theme.colors.border,
                    borderWidth: 1,
                    borderRadius: 6,
                    paddingHorizontal: 8,
                    paddingVertical: 5,
                    fontSize: fs.sm,
                  },
                  TABULAR,
                ]}
              />
              <Pressable
                accessibilityRole="button"
                onPress={saveBudget}
                style={({ pressed }) => ({
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 6,
                  backgroundColor: theme.colors.accent,
                  opacity: pressed ? 0.85 : 1,
                })}
              >
                <Text style={{ color: theme.colors.accentForeground, fontSize: fs.xs, fontWeight: "600" }}>
                  {t(locale, "保存", "Save")}
                </Text>
              </Pressable>
            </View>
          </SettingsRow>

          <SettingsRow
            label={t(locale, "预算预警通知阈值 (%)", "Budget Alert Threshold (%)")}
            hint={t(locale, "当月消费达到预算的该比例时推送桌面提醒", "Sends a daily notification once MTD spend reaches this percentage")}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <TextInput
                value={alertPctDraft}
                onChangeText={setAlertPctDraft}
                keyboardType="numeric"
                placeholder="85"
                placeholderTextColor={theme.colors.foregroundMuted}
                style={[
                  {
                    width: 80,
                    backgroundColor: theme.colors.surface0,
                    color: theme.colors.foreground,
                    borderColor: theme.colors.border,
                    borderWidth: 1,
                    borderRadius: 6,
                    paddingHorizontal: 8,
                    paddingVertical: 5,
                    fontSize: fs.sm,
                  },
                  TABULAR,
                ]}
              />
              <Pressable
                accessibilityRole="button"
                onPress={saveAlertPct}
                style={({ pressed }) => ({
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 6,
                  backgroundColor: theme.colors.accent,
                  opacity: pressed ? 0.85 : 1,
                })}
              >
                <Text style={{ color: theme.colors.accentForeground, fontSize: fs.xs, fontWeight: "600" }}>
                  {t(locale, "保存", "Save")}
                </Text>
              </Pressable>
            </View>
          </SettingsRow>

          <SettingsSwitch
            label={t(locale, "自动同步 LiteLLM 公开模型费率表 (24h 缓存)", "Auto-fetch LiteLLM Rate Table (24h cache)")}
            value={values.fetchLiteLlmRates}
            onValueChange={(fetchLiteLlmRates) => void patch({ fetchLiteLlmRates })}
          />

          <SettingsAction
            label={t(locale, "立即更新费率表并全量重扫日志", "Refresh Rates & Full Rescan")}
            actionLabel={refreshMut.isPending ? t(locale, "执行中…", "Running…") : t(locale, "立即执行", "Run Now")}
            disabled={refreshMut.isPending}
            onPress={() => {
              void refreshMut
                .mutateAsync({ fullRescan: true, refreshRates: true })
                .then((res) =>
                  toast.show(
                    t(locale, `重扫完成 (${res.scannedFiles} 文件)`, `Rescan finished (${res.scannedFiles} files)`),
                    { variant: "success" },
                  ),
                )
                .catch((err) =>
                  toast.error(err instanceof Error ? err.message : String(err)),
                );
            }}
          />
        </SettingsCard>
      </SettingsSection>

      {/* Custom Model Pricing Overrides */}
      <SettingsSection title={t(locale, "自定义模型单价 / 别名映射 (USD / 1M Tokens)", "Custom Model Rates & Aliases (USD / 1M)")}>
        <SettingsCard>
          <View style={{ padding: 12, gap: 8 }}>
            <View style={{ flexDirection: layout.compact ? "column" : "row", gap: 6 }}>
              <TextInput
                value={newModel}
                onChangeText={setNewModel}
                placeholder={t(locale, "模型 ID / 前缀 (如 my-model)", "Model ID / prefix")}
                placeholderTextColor={theme.colors.foregroundMuted}
                style={{
                  flex: 2,
                  backgroundColor: theme.colors.surface0,
                  color: theme.colors.foreground,
                  borderColor: theme.colors.border,
                  borderWidth: 1,
                  borderRadius: 6,
                  paddingHorizontal: 8,
                  paddingVertical: 6,
                  fontSize: fs.xs,
                }}
              />
              <TextInput
                value={newMapTo}
                onChangeText={setNewMapTo}
                placeholder={t(locale, "别名映射到 (可选)", "Alias mapTo (opt)")}
                placeholderTextColor={theme.colors.foregroundMuted}
                style={{
                  flex: 1.5,
                  backgroundColor: theme.colors.surface0,
                  color: theme.colors.foreground,
                  borderColor: theme.colors.border,
                  borderWidth: 1,
                  borderRadius: 6,
                  paddingHorizontal: 8,
                  paddingVertical: 6,
                  fontSize: fs.xs,
                }}
              />
            </View>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
              {[
                { val: newIn, set: setNewIn, ph: "In $/1M" },
                { val: newOut, set: setNewOut, ph: "Out $/1M" },
                { val: newCr, set: setNewCr, ph: "CR $/1M" },
                { val: newCw, set: setNewCw, ph: "CW $/1M" },
              ].map((f) => (
                <TextInput
                  key={f.ph}
                  value={f.val}
                  onChangeText={f.set}
                  keyboardType="numeric"
                  placeholder={f.ph}
                  placeholderTextColor={theme.colors.foregroundMuted}
                  style={[
                    {
                      width: 82,
                      backgroundColor: theme.colors.surface0,
                      color: theme.colors.foreground,
                      borderColor: theme.colors.border,
                      borderWidth: 1,
                      borderRadius: 6,
                      paddingHorizontal: 8,
                      paddingVertical: 5,
                      fontSize: fs.xs,
                    },
                    TABULAR,
                  ]}
                />
              ))}
              <Pressable
                accessibilityRole="button"
                onPress={addCustomPrice}
                style={({ pressed }) => ({
                  paddingHorizontal: 12,
                  paddingVertical: 6,
                  borderRadius: 6,
                  backgroundColor: theme.colors.accent,
                  opacity: pressed ? 0.85 : 1,
                })}
              >
                <Text style={{ color: theme.colors.accentForeground, fontSize: fs.xs, fontWeight: "600" }}>
                  {t(locale, "+ 添加/更新", "+ Save Rate")}
                </Text>
              </Pressable>
            </View>

            {values.customPrices.length > 0 ? (
              <View style={{ gap: 6, paddingTop: 6 }}>
                {values.customPrices.map((cp) => (
                  <View
                    key={cp.model}
                    style={{
                      flexDirection: "row",
                      justifyContent: "space-between",
                      alignItems: "center",
                      backgroundColor: theme.colors.surface2,
                      padding: 8,
                      borderRadius: 7,
                      gap: 8,
                    }}
                  >
                    <Text style={[{ flex: 1, color: theme.colors.foreground, fontSize: fs.xs }, TABULAR]}>
                      {cp.model}
                      {cp.mapTo ? ` → ${cp.mapTo}` : ""} · In:{cp.input ?? "—"} Out:{cp.output ?? "—"} CR:{cp.cacheRead ?? "—"} CW:{cp.cacheWrite ?? "—"}
                    </Text>
                    <Pressable accessibilityRole="button" hitSlop={6} onPress={() => removeCustomPrice(cp.model)}>
                      <Text style={{ color: theme.colors.statusDanger, fontSize: fs.xs, fontWeight: "600" }}>
                        {t(locale, "删除", "Remove")}
                      </Text>
                    </Pressable>
                  </View>
                ))}
              </View>
            ) : null}
          </View>
        </SettingsCard>
      </SettingsSection>

      {/* Local CLI Data Sources */}
      <SettingsSection title={t(locale, "本地 CLI 日志扫描源开关", "Local CLI Log Scanners")}>
        <SettingsCard>
          {PROVIDER_IDS.map((pid) => (
            <SettingsSwitch
              key={pid}
              label={PROVIDER_LABELS[pid] ?? pid}
              value={values.enabledProviders.includes(pid)}
              onValueChange={() => toggleProvider(pid)}
            />
          ))}
        </SettingsCard>
      </SettingsSection>

      {/* History Storage & Manual Cleanup */}
      <SettingsSection title={t(locale, "历史数据存储与手动清理", "History Storage & Manual Cleanup")}>
        <SettingsCard>
          <View
            style={{
              paddingHorizontal: 14,
              paddingVertical: 12,
              gap: 6,
              borderBottomWidth: 1,
              borderBottomColor: theme.colors.border,
            }}
          >
            <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", gap: 6 }}>
              <Text style={{ color: theme.colors.foreground, fontSize: fs.sm, fontWeight: "600" }}>
                {t(locale, "本地统计归档概览", "Local Archive Overview")}
              </Text>
              <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xs }, TABULAR]}>
                {storage
                  ? `${storage.totalCalls.toLocaleString()} ${t(locale, "条调用", "calls")} · ${storage.totalLiveTurns.toLocaleString()} ${t(locale, "条实时遥测", "live turns")} · ${formatBytes(storage.dbBytes)}`
                  : t(locale, "读取中…", "Loading…")}
              </Text>
            </View>
            {storage?.oldestTs != null && storage?.newestTs != null ? (
              <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xs }, TABULAR]}>
                {t(locale, "记录时间范围：", "Date span: ")}
                {formatDateIso(storage.oldestTs)} → {formatDateIso(storage.newestTs)}
              </Text>
            ) : storage ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs }}>
                {t(locale, "当前本地统计数据库为空。", "Local statistics database is currently empty.")}
              </Text>
            ) : null}
            {activeCutoffsSummary ? (
              <View
                style={{
                  marginTop: 4,
                  padding: 8,
                  borderRadius: 7,
                  backgroundColor: withAlpha(theme.colors.statusWarning, 0.1),
                  borderWidth: 1,
                  borderColor: withAlpha(theme.colors.statusWarning, 0.35),
                  flexDirection: layout.compact ? "column" : "row",
                  alignItems: layout.compact ? "flex-start" : "center",
                  justifyContent: "space-between",
                  gap: 8,
                }}
              >
                <Text style={[{ flex: 1, color: theme.colors.foreground, fontSize: fs.xs }, TABULAR]}>
                  {t(
                    locale,
                    `已启用旧日志防重导基线：${activeCutoffsSummary}`,
                    `Re-import cutoff active: ${activeCutoffsSummary}`,
                  )}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  disabled={resetCutoffMut.isPending}
                  onPress={() => {
                    void resetCutoffMut
                      .mutateAsync({ rescan: true })
                      .then(() =>
                        toast.show(
                          t(
                            locale,
                            "已解除忽略基线并重新扫描本地历史日志",
                            "Reset re-import cutoff and rescanned local logs",
                          ),
                          { variant: "success" },
                        ),
                      )
                      .catch((err) =>
                        toast.error(err instanceof Error ? err.message : String(err)),
                      );
                  }}
                  style={({ pressed }) => ({
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: 6,
                    backgroundColor: theme.colors.surface1,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    opacity: resetCutoffMut.isPending ? 0.55 : pressed ? 0.8 : 1,
                  })}
                >
                  <Text style={{ color: theme.colors.foreground, fontSize: fs.xs, fontWeight: "600" }}>
                    {resetCutoffMut.isPending
                      ? t(locale, "重扫中…", "Rescanning…")
                      : t(locale, "解除忽略并重扫", "Allow Re-import & Rescan")}
                  </Text>
                </Pressable>
              </View>
            ) : null}
          </View>

          <SettingsSelect
            label={t(locale, "清理时间范围", "Cleanup Range")}
            value={clearScope}
            options={[
              { label: t(locale, "7 天前的数据", "Older than 7 days"), value: "older_than_7d" },
              { label: t(locale, "30 天前的数据", "Older than 30 days"), value: "older_than_30d" },
              { label: t(locale, "90 天前的数据", "Older than 90 days"), value: "older_than_90d" },
              { label: t(locale, "180 天前的数据", "Older than 180 days"), value: "older_than_180d" },
              { label: t(locale, "365 天前的数据", "Older than 365 days"), value: "older_than_365d" },
              { label: t(locale, "指定日期之前", "Before specific date"), value: "before_date" },
              { label: t(locale, "全部历史统计数据", "All historical stats"), value: "all" },
            ]}
            onValueChange={(v) => setClearScope(v as ClearHistoryScope)}
          />

          {clearScope === "before_date" ? (
            <SettingsRow
              label={t(locale, "截止日期 (清理该日期之前的记录，不含当天)", "Cutoff Date (clear strictly before date)")}
            >
              <TextInput
                value={clearBeforeDate}
                onChangeText={setClearBeforeDate}
                placeholder="2026-12-01"
                placeholderTextColor={theme.colors.foregroundMuted}
                style={[
                  {
                    width: 132,
                    backgroundColor: theme.colors.surface0,
                    color: theme.colors.foreground,
                    borderColor: theme.colors.border,
                    borderWidth: 1,
                    borderRadius: 6,
                    paddingHorizontal: 8,
                    paddingVertical: 5,
                    fontSize: fs.sm,
                  },
                  TABULAR,
                ]}
              />
            </SettingsRow>
          ) : null}

          <SettingsSelect
            label={t(locale, "清理数据源", "Target Source")}
            value={clearProvider}
            options={providerCleanupOptions}
            onValueChange={setClearProvider}
          />

          <SettingsSwitch
            label={t(locale, "防止下次扫描重新导入旧日志", "Prevent Re-importing Cleared CLI Logs")}
            hint={t(
              locale,
              "记录清理时间基线，后续扫描将跳过该时间点之前的旧日志；不会修改或删除你的原始 CLI 日志文件",
              "Records a cutoff watermark so future scans skip older CLI logs; original CLI log files are never modified",
            )}
            value={preventReimport}
            onValueChange={setPreventReimport}
          />

          <SettingsRow
            label={t(locale, "清理历史统计数据", "Clear Historical Stats")}
            hint={t(
              locale,
              "仅删除 Usage Lens 本地统计数据库中的匹配记录并回收空间",
              "Removes matching records from Usage Lens local SQLite archive and compacts disk space",
            )}
          >
            <Pressable
              accessibilityRole="button"
              disabled={clearHistoryMut.isPending}
              onPress={openClearConfirm}
              style={({ pressed }) => ({
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: 6,
                backgroundColor: withAlpha(theme.colors.statusDanger, 0.14),
                borderWidth: 1,
                borderColor: withAlpha(theme.colors.statusDanger, 0.55),
                opacity: clearHistoryMut.isPending ? 0.55 : pressed ? 0.8 : 1,
              })}
            >
              <Icon name="Trash2" size={13} color={theme.colors.statusDanger} />
              <Text style={{ color: theme.colors.statusDanger, fontSize: fs.xs, fontWeight: "600" }}>
                {clearHistoryMut.isPending
                  ? t(locale, "清理中…", "Clearing…")
                  : t(locale, "清理数据…", "Clear Data…")}
              </Text>
            </Pressable>
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>

      <Modal
        title={t(locale, "确认清理历史统计数据", "Confirm History Cleanup")}
        icon={<Icon name="Trash2" size={16} color={theme.colors.statusDanger} />}
        open={confirmClearOpen}
        onOpenChange={(open) => {
          if (!clearHistoryMut.isPending) setConfirmClearOpen(open);
        }}
      >
        <Modal.Content>
          <View style={{ gap: 12 }}>
            <View
              style={{
                backgroundColor: theme.colors.surface2,
                borderRadius: 8,
                padding: 12,
                gap: 6,
                borderWidth: 1,
                borderColor: theme.colors.border,
              }}
            >
              <Text style={{ color: theme.colors.foreground, fontSize: fs.sm, fontWeight: "600" }}>
                {t(locale, "清理范围：", "Scope: ")}
                {clearScopeLabel}
              </Text>
              <Text style={{ color: theme.colors.foreground, fontSize: fs.sm }}>
                {t(locale, "数据源：", "Source: ")}
                {clearProvider === "all"
                  ? t(locale, "全部数据源", "All sources")
                  : (PROVIDER_LABELS[clearProvider] ?? clearProvider)}
              </Text>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs }}>
                {preventReimport
                  ? t(
                      locale,
                      "防重新导入：已开启（后续扫描将忽略该时间点之前的本地旧日志，可随时在设置中解除）",
                      "Prevent re-import: ON (older local logs will be skipped on future scans; reversible in Settings)",
                    )
                  : t(
                      locale,
                      "防重新导入：已关闭（后续执行全量重扫时可能从本地 CLI 日志重新导入）",
                      "Prevent re-import: OFF (a future full rescan may re-import records from local CLI logs)",
                    )}
              </Text>
            </View>

            <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs, lineHeight: 18 }}>
              {t(
                locale,
                "此操作将从 Usage Lens 本地数据库 (usage-lens.db) 中永久删除匹配的历史调用与实时遥测记录，且无法撤销。你的原始本地 CLI 日志文件不会被修改或删除。",
                "This permanently deletes matching historical call records and live telemetry from Usage Lens's local database (usage-lens.db) and cannot be undone. Your original local CLI log files are never touched.",
              )}
            </Text>

            <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8, paddingTop: 4 }}>
              <Pressable
                accessibilityRole="button"
                disabled={clearHistoryMut.isPending}
                onPress={() => setConfirmClearOpen(false)}
                style={({ pressed }) => ({
                  paddingHorizontal: 14,
                  paddingVertical: 8,
                  borderRadius: 7,
                  backgroundColor: theme.colors.surface2,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  opacity: clearHistoryMut.isPending ? 0.55 : pressed ? 0.8 : 1,
                })}
              >
                <Text style={{ color: theme.colors.foreground, fontSize: fs.sm, fontWeight: "600" }}>
                  {t(locale, "取消", "Cancel")}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={clearHistoryMut.isPending}
                onPress={executeClearHistory}
                style={({ pressed }) => ({
                  paddingHorizontal: 14,
                  paddingVertical: 8,
                  borderRadius: 7,
                  backgroundColor: withAlpha(theme.colors.statusDanger, 0.16),
                  borderWidth: 1,
                  borderColor: theme.colors.statusDanger,
                  opacity: clearHistoryMut.isPending ? 0.55 : pressed ? 0.8 : 1,
                })}
              >
                <Text style={{ color: theme.colors.statusDanger, fontSize: fs.sm, fontWeight: "700" }}>
                  {clearHistoryMut.isPending
                    ? t(locale, "清理中…", "Clearing…")
                    : t(locale, "确认清理", "Confirm Clear")}
                </Text>
              </Pressable>
            </View>
          </View>
        </Modal.Content>
      </Modal>
    </ScrollView>
  );
}
