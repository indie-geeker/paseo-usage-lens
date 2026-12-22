import { useMemo, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import type {
  AgentSessionNode,
  DashboardReport,
  TaskWorkspaceRow,
  TurnWaterfallRow,
} from "../../shared/contracts";
import {
  formatDateTimeShort,
  formatDurationShort,
  formatFidelityLabel,
  formatMs,
  formatPct,
  formatProviderLabel,
  formatTokens,
  formatTps,
  formatUsd,
  shortModelName,
  t,
  type Locale,
} from "../../shared/format";
import { stableSeriesColor, withAlpha } from "../../shared/palette";
import {
  CardFrame,
  fontSizes,
  PillGroup,
  ProgressMeterBar,
  ScatterPlot,
  TABULAR,
  TagBadge,
  type Theme,
} from "../charts";

type TaskSubView = "tasks" | "projects";
type HistMode = "cost" | "duration";

export function TasksView({
  theme,
  locale,
  compact,
  report,
  search,
  sortBy,
  includeExternal,
  onChangeSearch,
  onChangeSort,
  onToggleExternal,
  onOpenWorkspace,
  onOpenAgent,
  onFilterProject,
}: {
  theme: Theme;
  locale: Locale;
  compact: boolean;
  report: DashboardReport;
  search: string;
  sortBy: "work" | "total" | "cost" | "ttft" | "cacheHit" | "recent";
  includeExternal: boolean;
  onChangeSearch: (s: string) => void;
  onChangeSort: (s: "work" | "total" | "cost" | "ttft" | "cacheHit" | "recent") => void;
  onToggleExternal: () => void;
  onOpenWorkspace?: (workspaceId: string) => void;
  onOpenAgent?: (agentId: string) => void;
  onFilterProject?: (projectName: string) => void;
}) {
  const fs = fontSizes(theme);
  const [subView, setSubView] = useState<TaskSubView>("tasks");
  const [histMode, setHistMode] = useState<HistMode>("cost");
  const [visibleCount, setVisibleCount] = useState(30);
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);
  const [expandedSessionId, setExpandedSessionId] = useState<string | null>(null);

  const scatterDots = useMemo(
    () =>
      report.tasks.slice(0, 80).map((tk) => ({
        id: tk.id,
        x: Math.max(1000, tk.durationMs) / 60_000,
        y: tk.workTokens,
        size: Math.min(18, Math.max(7, Math.round(Math.log10(Math.max(10, tk.requests * 10)) * 4))),
        color: stableSeriesColor(theme, tk.models[0] ?? tk.projectName),
        label: `${tk.title} (${tk.projectName})`,
        detail: `${formatDurationShort(tk.durationMs)} · Work ${formatTokens(tk.workTokens)} · ${formatUsd(tk.costUsd)} · ${t(locale, "命中", "Hit")} ${formatPct(tk.cacheHitRate, 0)} · ${tk.subagentCount} ${t(locale, "子 Agent", "subagents")}`,
      })),
    [report.tasks, theme, locale],
  );

  const activeHistogram =
    histMode === "cost" ? report.taskCostHistogram : report.taskDurationHistogram;
  const histPeak = Math.max(1, ...activeHistogram.map((b) => b.count));

  return (
    <View style={{ gap: 12 }}>
      {/* Top Controls */}
      <View
        style={{
          backgroundColor: theme.colors.surface1,
          borderColor: theme.colors.border,
          borderWidth: 1,
          borderRadius: 10,
          padding: 10,
          gap: 8,
        }}
      >
        <View
          style={{
            flexDirection: compact ? "column" : "row",
            justifyContent: "space-between",
            alignItems: compact ? "stretch" : "center",
            gap: 8,
          }}
        >
          <PillGroup
            theme={theme}
            compact
            value={subView}
            onChange={setSubView}
            options={[
              { value: "tasks", label: t(locale, `按任务/工作区 (${report.tasks.length})`, `By Task / Workspace (${report.tasks.length})`) },
              { value: "projects", label: t(locale, `按项目 (${report.projects.length})`, `By Project (${report.projects.length})`) },
            ]}
          />

          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: includeExternal }}
              onPress={onToggleExternal}
              style={({ pressed }) => ({
                paddingHorizontal: 8,
                paddingVertical: 4,
                borderRadius: 7,
                backgroundColor: includeExternal ? withAlpha(theme.colors.accent, 0.16) : theme.colors.surface2,
                borderWidth: 1,
                borderColor: includeExternal ? theme.colors.accent : theme.colors.border,
                opacity: pressed ? 0.8 : 1,
              })}
            >
              <Text style={{ color: theme.colors.foreground, fontSize: fs.xs }}>
                {includeExternal ? "✓ " : ""}
                {t(locale, "含 Paseo 外 CLI 会话", "Include external CLI")}
              </Text>
            </Pressable>

            <PillGroup
              theme={theme}
              compact
              value={sortBy}
              onChange={onChangeSort}
              options={[
                { value: "cost", label: t(locale, "费用", "Cost") },
                { value: "work", label: "Work" },
                { value: "total", label: "Total" },
                { value: "ttft", label: "TTFT" },
                { value: "cacheHit", label: t(locale, "低命中", "Low Cache") },
                { value: "recent", label: t(locale, "最近", "Recent") },
              ]}
            />
          </View>
        </View>

        <TextInput
          value={search}
          onChangeText={onChangeSearch}
          placeholder={t(locale, "搜索任务标题、项目名、Git 分支或模型…", "Search task title, project, branch, or model…")}
          placeholderTextColor={theme.colors.foregroundMuted}
          style={{
            backgroundColor: theme.colors.surface0,
            color: theme.colors.foreground,
            borderColor: theme.colors.border,
            borderWidth: 1,
            borderRadius: 8,
            paddingHorizontal: 10,
            paddingVertical: 7,
            fontSize: fs.sm,
          }}
        />
      </View>

      {/* Visual Scatter + Switchable Cost/Duration Distribution */}
      <View style={{ flexDirection: compact ? "column" : "row", gap: 10 }}>
        <CardFrame
          theme={theme}
          fill={!compact}
          title={t(locale, "任务体量散点 (时长 vs 有效 Token)", "Task Size Scatter (Duration vs Work Tokens)")}
        >
          <ScatterPlot
            theme={theme}
            dots={scatterDots}
            xLabel={t(locale, "任务时长 (分钟)", "Duration (min)")}
            yLabel="Work"
            formatX={(m) => `${Math.round(m)}m`}
            formatY={formatTokens}
            locale={locale}
          />
        </CardFrame>

        <CardFrame
          theme={theme}
          fill={!compact}
          title={
            histMode === "cost"
              ? t(locale, "单任务费用分布", "Task Cost Distribution")
              : t(locale, "单任务时长分布", "Task Duration Distribution")
          }
          trailing={
            <PillGroup
              theme={theme}
              compact
              value={histMode}
              onChange={setHistMode}
              options={[
                { value: "cost", label: t(locale, "费用", "Cost") },
                { value: "duration", label: t(locale, "时长", "Duration") },
              ]}
            />
          }
        >
          <View style={{ gap: 6 }}>
            {activeHistogram.map((bin) => (
              <View key={bin.label} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Text style={[{ width: 72, color: theme.colors.foregroundMuted, fontSize: fs.xs }, TABULAR]}>
                  {bin.label}
                </Text>
                <View style={{ flex: 1 }}>
                  <ProgressMeterBar theme={theme} ratio={bin.count / histPeak} color={theme.colors.accent} height={8} />
                </View>
                <Text style={[{ width: 32, textAlign: "right", color: theme.colors.foreground, fontSize: fs.xs }, TABULAR]}>
                  {bin.count}
                </Text>
              </View>
            ))}
          </View>
        </CardFrame>
      </View>

      {subView === "projects" ? (
        <CardFrame
          theme={theme}
          title={t(locale, "按项目 Token 汇总", "Token Usage by Project")}
          subtitle={onFilterProject ? t(locale, "点击项目可按该项目全局筛选", "Tap a project to filter globally") : undefined}
        >
          {report.projects.length === 0 ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.sm }}>
              {t(locale, "暂无项目数据", "No project usage found")}
            </Text>
          ) : (
            <View style={{ gap: 8 }}>
              {report.projects.map((p) => {
                const peak = Math.max(1, report.projects[0]?.workTokens ?? 1);
                return (
                  <Pressable
                    key={p.projectName}
                    accessibilityRole="button"
                    disabled={!onFilterProject}
                    onPress={() => onFilterProject?.(p.projectName)}
                    style={({ pressed }) => ({ gap: 4, opacity: pressed ? 0.78 : 1 })}
                  >
                    <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                      <Text numberOfLines={1} style={{ flex: 1, color: theme.colors.foreground, fontSize: fs.sm, fontWeight: "600" }}>
                        {p.projectName} · {p.taskCount} {t(locale, "个任务", "tasks")}
                      </Text>
                      <Text style={[{ color: theme.colors.foreground, fontSize: fs.xs, fontWeight: "600" }, TABULAR]}>
                        {formatTokens(p.workTokens)} · {formatUsd(p.costUsd)} · {formatPct(p.cacheHitRate, 0)}
                      </Text>
                    </View>
                    <ProgressMeterBar
                      theme={theme}
                      ratio={p.workTokens / peak}
                      color={stableSeriesColor(theme, `proj:${p.projectName}`)}
                      height={6}
                    />
                    <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: fs.xxs }}>
                      {t(locale, "主力模型", "Top model")}: {p.topModel} · {p.requests} {t(locale, "次请求", "reqs")} · Total {formatTokens(p.totalTokens)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}
        </CardFrame>
      ) : (
        <CardFrame
          theme={theme}
          title={t(
            locale,
            `任务归因树 (${Math.min(visibleCount, report.tasks.length)} / ${report.tasks.length})`,
            `Task Tree (${Math.min(visibleCount, report.tasks.length)} / ${report.tasks.length})`,
          )}
          subtitle={t(locale, "Workspace → 主/子 Agent → 单轮瀑布流，点击逐级展开", "Workspace → Main/Subagents → Per-turn waterfall")}
        >
          {report.tasks.length === 0 ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: fs.sm }}>
              {t(locale, "当前筛选范围暂无任务记录", "No tasks match current filter")}
            </Text>
          ) : (
            <View style={{ gap: 8 }}>
              {report.tasks.slice(0, visibleCount).map((tk) => (
                <TaskTreeItem
                  key={tk.id}
                  theme={theme}
                  locale={locale}
                  task={tk}
                  expanded={expandedTaskId === tk.id}
                  expandedSessionId={expandedSessionId}
                  onToggleTask={() => setExpandedTaskId(expandedTaskId === tk.id ? null : tk.id)}
                  onToggleSession={(sid) =>
                    setExpandedSessionId(expandedSessionId === sid ? null : sid)
                  }
                  onOpenWorkspace={onOpenWorkspace}
                  onOpenAgent={onOpenAgent}
                />
              ))}
              {visibleCount < report.tasks.length ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setVisibleCount((c) => c + 30)}
                  style={({ pressed }) => ({
                    alignSelf: "center",
                    paddingHorizontal: 14,
                    paddingVertical: 7,
                    borderRadius: 8,
                    backgroundColor: theme.colors.surface2,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    opacity: pressed ? 0.78 : 1,
                  })}
                >
                  <Text style={{ color: theme.colors.accent, fontSize: fs.xs, fontWeight: "600" }}>
                    {t(
                      locale,
                      `加载更多（剩余 ${report.tasks.length - visibleCount} 个任务）`,
                      `Show more (${report.tasks.length - visibleCount} remaining)`,
                    )}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          )}
        </CardFrame>
      )}
    </View>
  );
}

function TaskTreeItem({
  theme,
  locale,
  task,
  expanded,
  expandedSessionId,
  onToggleTask,
  onToggleSession,
  onOpenWorkspace,
  onOpenAgent,
}: {
  theme: Theme;
  locale: Locale;
  task: TaskWorkspaceRow;
  expanded: boolean;
  expandedSessionId: string | null;
  onToggleTask: () => void;
  onToggleSession: (sid: string) => void;
  onOpenWorkspace?: (wsId: string) => void;
  onOpenAgent?: (agentId: string) => void;
}) {
  const fs = fontSizes(theme);
  const subRatio =
    task.mainTokens + task.subagentTokens > 0
      ? task.subagentTokens / (task.mainTokens + task.subagentTokens)
      : 0;

  return (
    <View
      style={{
        backgroundColor: theme.colors.surface2,
        borderColor: expanded ? theme.colors.accent : theme.colors.border,
        borderWidth: 1,
        borderRadius: 10,
        padding: 10,
        gap: 8,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={onToggleTask}
        style={({ pressed }) => ({ gap: 6, opacity: pressed ? 0.85 : 1 })}
      >
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Text numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: fs.sm, fontWeight: "700", flexShrink: 1 }}>
              {expanded ? "▾ " : "▸ "}
              {task.title}
            </Text>
            <TagBadge theme={theme} label={task.projectName} />
            {task.isExternalCli ? (
              <TagBadge theme={theme} label={t(locale, "外部 CLI", "External")} />
            ) : null}
            {task.subagentCount > 0 ? (
              <TagBadge
                theme={theme}
                label={`+${task.subagentCount} ${t(locale, "子 Agent", "sub")}`}
                color={theme.colors.accent}
              />
            ) : null}
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <TagBadge theme={theme} label={formatUsd(task.costUsd)} color={theme.colors.accent} />
            {task.workspaceId && onOpenWorkspace ? (
              <Pressable accessibilityRole="button" hitSlop={6} onPress={() => onOpenWorkspace(task.workspaceId!)}>
                <Text style={{ color: theme.colors.accent, fontSize: fs.xs, fontWeight: "600" }}>
                  {t(locale, "进入 →", "Open →")}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>

        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
          <Text style={[{ color: theme.colors.foreground, fontSize: fs.xs, fontWeight: "600" }, TABULAR]}>
            Work {formatTokens(task.workTokens)}
          </Text>
          <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xs }, TABULAR]}>
            Total {formatTokens(task.totalTokens)}
          </Text>
          <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xs }, TABULAR]}>
            {t(locale, "命中", "Hit")} {formatPct(task.cacheHitRate, 0)}
          </Text>
          <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xs }, TABULAR]}>
            TTFT {formatMs(task.p50TtftMs)}
          </Text>
          <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xs }, TABULAR]}>
            {task.requests} {t(locale, "轮", "r")} · {formatDurationShort(task.durationMs)}
          </Text>
          <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: fs.xs }}>
            {task.models.slice(0, 3).map(shortModelName).join(", ")}
          </Text>
        </View>

        {task.subagentCount > 0 ? (
          <View style={{ gap: 2 }}>
            <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xxs }, TABULAR]}>
              {t(locale, "主 Agent vs 子 Agent 占比", "Main vs Subagent split")}:{" "}
              {formatTokens(task.mainTokens)} ({formatPct(1 - subRatio, 0)}) / {formatTokens(task.subagentTokens)} ({formatPct(subRatio, 0)})
            </Text>
            <ProgressMeterBar theme={theme} ratio={1 - subRatio} color={theme.colors.accent} height={4} />
          </View>
        ) : null}
      </Pressable>

      {/* Level 2: Sessions (Main + Subagents) */}
      {expanded ? (
        <View style={{ borderTopWidth: 1, borderTopColor: theme.colors.border, paddingTop: 8, gap: 6 }}>
          {task.sessions.map((sess) => (
            <SessionNodeItem
              key={sess.id}
              theme={theme}
              locale={locale}
              session={sess}
              expanded={expandedSessionId === sess.id}
              onToggle={() => onToggleSession(sess.id)}
              onOpenAgent={onOpenAgent}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

function SessionNodeItem({
  theme,
  locale,
  session,
  expanded,
  onToggle,
  onOpenAgent,
}: {
  theme: Theme;
  locale: Locale;
  session: AgentSessionNode;
  expanded: boolean;
  onToggle: () => void;
  onOpenAgent?: (agentId: string) => void;
}) {
  const fs = fontSizes(theme);
  return (
    <View
      style={{
        marginLeft: session.isSubagent ? 16 : 0,
        backgroundColor: theme.colors.surface1,
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: 8,
        padding: 8,
        gap: 6,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={onToggle}
        style={({ pressed }) => ({ gap: 4, opacity: pressed ? 0.85 : 1 })}
      >
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 0 }}>
            <TagBadge
              theme={theme}
              label={session.isSubagent ? t(locale, "子 Agent", "Subagent") : t(locale, "主 Agent", "Main")}
              color={session.isSubagent ? theme.colors.statusWarning : theme.colors.accent}
            />
            <Text numberOfLines={1} style={{ flexShrink: 1, color: theme.colors.foreground, fontSize: fs.xs, fontWeight: "600" }}>
              {expanded ? "▾ " : "▸ "}
              {session.title}
            </Text>
          </View>
          {session.paseoAgentId && onOpenAgent ? (
            <Pressable accessibilityRole="button" hitSlop={6} onPress={() => onOpenAgent(session.paseoAgentId!)}>
              <Text style={{ color: theme.colors.accent, fontSize: fs.xs, fontWeight: "600" }}>
                {t(locale, "打开会话 →", "Chat →")}
              </Text>
            </Pressable>
          ) : null}
        </View>
        <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xxs }, TABULAR]}>
          {formatProviderLabel(session.provider)} · Work {formatTokens(session.workTokens)} · Total {formatTokens(session.totalTokens)} · {formatUsd(session.costUsd)} · {t(locale, "命中", "Hit")} {formatPct(session.cacheHitRate, 0)} · TTFT {formatMs(session.p50TtftMs)} · {t(locale, "峰值上下文", "Peak Ctx")} {formatTokens(session.maxContextTokens)}
        </Text>
      </Pressable>

      {/* Level 3: Per-turn waterfall */}
      {expanded ? (
        <View style={{ borderTopWidth: 1, borderTopColor: withAlpha(theme.colors.border, 0.5), paddingTop: 6, gap: 4 }}>
          {session.turns.map((turn, idx) => (
            <TurnWaterfallItem key={`${turn.id}-${idx}`} theme={theme} locale={locale} turn={turn} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

export function TurnWaterfallItem({
  theme,
  locale,
  turn,
}: {
  theme: Theme;
  locale: Locale;
  turn: TurnWaterfallRow;
}) {
  const fs = fontSizes(theme);
  const ctxPct =
    turn.contextLimit && turn.contextLimit > 0 ? turn.contextTokens / turn.contextLimit : null;
  return (
    <View
      style={{
        backgroundColor: theme.colors.surface0,
        borderRadius: 6,
        padding: 8,
        gap: 4,
        borderLeftWidth: 3,
        borderLeftColor: turn.cacheBusted
          ? theme.colors.statusWarning
          : turn.speedFidelity === "exact"
            ? theme.colors.statusSuccess
            : theme.colors.accent,
      }}
    >
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
        <Text numberOfLines={1} style={{ flex: 1, color: theme.colors.foreground, fontSize: fs.xs, fontWeight: "600" }}>
          {formatDateTimeShort(turn.ts)} · {shortModelName(turn.model)}
          {turn.promptPreview ? ` · ${turn.promptPreview}` : ""}
        </Text>
        <View style={{ flexDirection: "row", gap: 4 }}>
          {turn.cacheBusted ? (
            <TagBadge theme={theme} label={t(locale, "缓存失效", "Bust")} color={theme.colors.statusWarning} />
          ) : null}
          {turn.compacted ? (
            <TagBadge theme={theme} label={t(locale, "压缩", "Compact")} color={theme.colors.accent} />
          ) : null}
        </View>
      </View>

      {/* Structured 2-line scannable metrics */}
      <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 10, rowGap: 2 }}>
        <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xxs }, TABULAR]}>
          {t(locale, "新入/出", "In/Out")} {formatTokens(turn.input)}/{formatTokens(turn.output)}
        </Text>
        <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xxs }, TABULAR]}>
          {t(locale, "缓存读/写", "CR/CW")} {formatTokens(turn.cacheRead)}/{formatTokens(turn.cacheWrite)} ({formatPct(turn.cacheHitRate, 0)})
        </Text>
        <Text style={[{ color: theme.colors.foreground, fontSize: fs.xxs, fontWeight: "600" }, TABULAR]}>
          {formatUsd(turn.costUsd)}
        </Text>
        <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xxs }, TABULAR]}>
          TTFT {formatMs(turn.ttftMs)} ({formatFidelityLabel(turn.speedFidelity, locale)}) · {formatTps(turn.tps)}
        </Text>
        {ctxPct != null ? (
          <Text style={[{ color: theme.colors.foregroundMuted, fontSize: fs.xxs }, TABULAR]}>
            {t(locale, "上下文", "Ctx")} {formatTokens(turn.contextTokens)}/{formatTokens(turn.contextLimit!)} ({formatPct(ctxPct, 0)})
          </Text>
        ) : null}
      </View>
    </View>
  );
}
