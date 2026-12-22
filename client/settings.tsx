import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import {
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
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  PROVIDER_IDS,
  PROVIDER_LABELS,
  type CustomModelPrice,
  type StudioSettings,
} from "../shared/contracts";
import { t } from "../shared/format";
import { normalizeModelKey } from "../shared/pricing";
import { fontSizes, TABULAR } from "./charts";
import { useLocale, usePatchStudioSettings, useRefreshMutation } from "./hooks";

export function StudioSettingsScreen({ theme, layout }: PluginSurfaceProps) {
  const locale = useLocale();
  const fs = fontSizes(theme);
  const toast = useToast();
  const { state, values, patch: patchSettings } = usePatchStudioSettings();
  const refreshMut = useRefreshMutation();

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
    </ScrollView>
  );
}
