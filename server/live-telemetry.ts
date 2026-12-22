import type { PluginHookAgent, PluginTurnOutcome } from "@getpaseo/plugin/server";
import type { LiveActiveTurn, LivePulseEvent } from "../shared/contracts";
import { extractInnerSessionId, type PaseoServerApi } from "./paseo-bridge";
import { computeTps, num } from "./scanners/util";
import type { StoredLiveTurn, StudioStore } from "./sqlite";

interface ActiveTurnTracker {
  agentId: string;
  workspaceId: string | null;
  parentAgentId: string | null;
  turnId: string;
  provider: string;
  model: string;
  thinkingLevel: string | null;
  cwd: string;
  title: string;
  sessionId: string | null;
  promptPreview: string;
  startedAt: number;
  firstTokenAt: number | null;
  firstAnswerAt: number | null;
  phase: LiveActiveTurn["phase"];
  toolStarts: Map<string, number>;
  toolDurationMs: number;
  toolCount: number;
  compacted: boolean;
  streamUsage: Record<string, unknown> | null;
  unsubscribe: (() => void) | null;
}

export class LiveTelemetryCollector {
  private readonly active = new Map<string, ActiveTurnTracker>();
  private readonly listeners = new Set<(event: LivePulseEvent) => void>();
  private enabled = true;

  private readonly store: StudioStore;

  constructor(store: StudioStore) {
    this.store = store;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.cleanupAll();
    }
  }

  subscribe(listener: (event: LivePulseEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emit(event: LivePulseEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        /* ignore subscriber error */
      }
    }
  }

  getActiveTurns(): LiveActiveTurn[] {
    const now = Date.now();
    const out: LiveActiveTurn[] = [];
    for (const t of this.active.values()) {
      out.push({
        agentId: t.agentId,
        workspaceId: t.workspaceId,
        title: t.title,
        provider: t.provider,
        model: t.model,
        startedAt: t.startedAt,
        elapsedMs: Math.max(0, now - t.startedAt),
        ttftMs: t.firstTokenAt != null ? Math.max(1, t.firstTokenAt - t.startedAt) : null,
        phase: t.phase,
      });
    }
    return out;
  }

  async onTurnBefore(
    agent: PluginHookAgent,
    turnId: string | null,
    paseo: PaseoServerApi,
  ): Promise<void> {
    if (!this.enabled) return;
    const now = Date.now();
    const tid = turnId || `live-${now}`;

    // Clean up any stale tracker for the same agent
    this.releaseAgent(agent.id);

    const tracker: ActiveTurnTracker = {
      agentId: agent.id,
      workspaceId: agent.workspaceId,
      parentAgentId: agent.parentAgentId,
      turnId: tid,
      provider: agent.provider,
      model: "unknown",
      thinkingLevel: null,
      cwd: agent.cwd,
      title: agent.title || agent.id.slice(0, 8),
      sessionId: null,
      promptPreview: "",
      startedAt: now,
      firstTokenAt: null,
      firstAnswerAt: null,
      phase: "waiting_first_token",
      toolStarts: new Map(),
      toolDurationMs: 0,
      toolCount: 0,
      compacted: false,
      streamUsage: null,
      unsubscribe: null,
    };

    this.active.set(agent.id, tracker);

    // Attach real-time timeline stream observer to catch exact millisecond first-token arrival
    try {
      const ref = paseo.agents.ref(agent.id);
      const unsub = ref.timeline.subscribe((event: unknown) => {
        this.processTimelineEvent(tracker, event);
      });
      tracker.unsubscribe = () => {
        try {
          unsub();
        } catch {
          /* ignore */
        }
      };

      // Fetch initial model/session metadata asynchronously (non-blocking)
      void ref
        .refresh()
        .then(() => {
          const rt = ref.runtimeInfo as unknown as Record<string, unknown> | null;
          if (rt) {
            if (typeof rt.model === "string" && rt.model) tracker.model = rt.model;
            if (typeof rt.thinkingOptionId === "string") {
              tracker.thinkingLevel = rt.thinkingOptionId;
            }
            const sid = extractInnerSessionId(rt.sessionId);
            if (sid) tracker.sessionId = sid;
          }
        })
        .catch(() => {
          /* ignore */
        });
    } catch {
      /* stream subscription unsupported on this host */
    }

    this.emit({
      kind: "active_turn",
      ts: now,
      workspaceId: agent.workspaceId,
      agentId: agent.id,
      activeTurns: this.getActiveTurns(),
    });
  }

  /** Exposed for unit tests; processes one raw PaseoAgentTimelineEvent payload. */
  ingestStreamEventForTest(agentId: string, rawEvent: unknown, nowMs?: number): void {
    const tracker = this.active.get(agentId);
    if (!tracker) return;
    this.processTimelineEvent(tracker, rawEvent, nowMs);
  }

  private processTimelineEvent(
    tracker: ActiveTurnTracker,
    rawEvent: unknown,
    nowMs = Date.now(),
  ): void {
    if (!rawEvent || typeof rawEvent !== "object") return;
    const ev = rawEvent as Record<string, unknown>;
    const entries: Record<string, unknown>[] = [];

    // Canonical Paseo SDK shape: AgentStreamMessageSchema["payload"] =
    // { agentId, event: { type: "timeline" | "turn_completed" | ..., item?, usage?, turnId? }, timestamp }
    const streamEvent =
      ev.event && typeof ev.event === "object" ? (ev.event as Record<string, unknown>) : null;

    if (streamEvent) {
      const eventType = String(streamEvent.type ?? "");
      const eventTurnId = typeof streamEvent.turnId === "string" ? streamEvent.turnId : null;

      // Drop events explicitly tagged for a different turn
      if (
        eventTurnId &&
        tracker.turnId &&
        !tracker.turnId.startsWith("live-") &&
        eventTurnId !== tracker.turnId
      ) {
        return;
      }

      if (eventType === "turn_started") {
        if (eventTurnId && tracker.turnId.startsWith("live-")) {
          tracker.turnId = eventTurnId;
        }
        return;
      }

      if (eventType === "thread_started") {
        const sid = extractInnerSessionId(streamEvent.sessionId);
        if (sid) tracker.sessionId = sid;
        return;
      }

      if (eventType === "model_changed") {
        const rt = streamEvent.runtimeInfo as Record<string, unknown> | undefined;
        if (rt && typeof rt === "object") {
          if (typeof rt.model === "string" && rt.model) tracker.model = rt.model;
          if (typeof rt.thinkingOptionId === "string") tracker.thinkingLevel = rt.thinkingOptionId;
          const sid = extractInnerSessionId(rt.sessionId);
          if (sid) tracker.sessionId = sid;
        }
        return;
      }

      if (eventType === "thinking_option_changed") {
        if (typeof streamEvent.thinkingOptionId === "string") {
          tracker.thinkingLevel = streamEvent.thinkingOptionId;
        }
        return;
      }

      if (eventType === "turn_completed" || eventType === "usage_updated") {
        if (streamEvent.usage && typeof streamEvent.usage === "object") {
          tracker.streamUsage = streamEvent.usage as Record<string, unknown>;
        }
        return;
      }

      if (eventType === "timeline" && streamEvent.item && typeof streamEvent.item === "object") {
        entries.push(streamEvent.item as Record<string, unknown>);
      }
    } else if (ev.entry && typeof ev.entry === "object") {
      // Legacy fallback shapes
      entries.push(ev.entry as Record<string, unknown>);
    } else if (ev.item && typeof ev.item === "object") {
      entries.push(ev);
    } else if (Array.isArray(ev.entries)) {
      for (const e of ev.entries) {
        if (e && typeof e === "object") entries.push(e as Record<string, unknown>);
      }
    }

    if (entries.length === 0) return;

    let phaseChanged = false;
    for (const entry of entries) {
      const item = (entry.item && typeof entry.item === "object"
        ? entry.item
        : entry) as Record<string, unknown>;
      const type = String(item.type ?? entry.itemType ?? "");

      if (type === "user_message") {
        if (!tracker.promptPreview && typeof item.text === "string" && item.text.trim()) {
          tracker.promptPreview = item.text.replace(/\s+/g, " ").trim().slice(0, 120);
        }
        continue;
      }

      if (type === "compaction") {
        tracker.compacted = true;
        continue;
      }

      if (type === "reasoning") {
        if (tracker.firstTokenAt == null) {
          tracker.firstTokenAt = nowMs;
          phaseChanged = true;
        }
        if (tracker.phase !== "thinking") {
          tracker.phase = "thinking";
          phaseChanged = true;
        }
      } else if (type === "assistant_message") {
        const text = typeof item.text === "string" ? item.text : "";
        if (tracker.firstTokenAt == null) {
          tracker.firstTokenAt = nowMs;
          phaseChanged = true;
        }
        if (tracker.firstAnswerAt == null && text.length > 0) {
          tracker.firstAnswerAt = nowMs;
          phaseChanged = true;
        }
        if (tracker.phase !== "responding") {
          tracker.phase = "responding";
          phaseChanged = true;
        }
      } else if (type === "tool_call") {
        if (tracker.firstTokenAt == null) {
          tracker.firstTokenAt = nowMs;
          phaseChanged = true;
        }
        const callId = String(item.callId ?? item.id ?? `tool-${tracker.toolCount}`);
        const status = String(item.status ?? "");
        if (
          status === "completed" ||
          status === "failed" ||
          status === "error" ||
          status === "canceled"
        ) {
          const started = tracker.toolStarts.get(callId);
          if (started != null) {
            tracker.toolDurationMs += Math.max(0, nowMs - started);
            tracker.toolStarts.delete(callId);
          }
          if (tracker.toolStarts.size === 0 && tracker.phase === "running_tool") {
            tracker.phase = "thinking";
            phaseChanged = true;
          }
        } else if (!tracker.toolStarts.has(callId)) {
          tracker.toolStarts.set(callId, nowMs);
          tracker.toolCount += 1;
          tracker.phase = "running_tool";
          phaseChanged = true;
        }
      }
    }

    if (phaseChanged) {
      this.emit({
        kind: "active_turn",
        ts: nowMs,
        workspaceId: tracker.workspaceId,
        agentId: tracker.agentId,
        activeTurns: this.getActiveTurns(),
      });
    }
  }

  async onTurnAfter(
    agent: PluginHookAgent,
    turnId: string | null,
    outcome: PluginTurnOutcome,
    paseo: PaseoServerApi,
  ): Promise<void> {
    const now = Date.now();
    const tracker = this.active.get(agent.id);
    this.releaseAgent(agent.id);

    if (!this.enabled) return;

    // Close any unclosed tool spans
    if (tracker) {
      for (const startTs of tracker.toolStarts.values()) {
        tracker.toolDurationMs += Math.max(0, now - startTs);
      }
      tracker.toolStarts.clear();
    }

    const ref = paseo.agents.ref(agent.id);
    let model = tracker?.model ?? "unknown";
    let thinkingLevel = tracker?.thinkingLevel ?? null;
    let sessionId = tracker?.sessionId ?? null;
    let usage: Record<string, unknown> | null = tracker?.streamUsage ?? null;

    try {
      await ref.refresh();
      const rt = ref.runtimeInfo as unknown as Record<string, unknown> | null;
      if (rt) {
        if (typeof rt.model === "string" && rt.model) model = rt.model;
        if (typeof rt.thinkingOptionId === "string") thinkingLevel = rt.thinkingOptionId;
        sessionId = extractInnerSessionId(rt.sessionId) ?? sessionId;
      }
      const refUsage = ref.lastUsage as unknown as Record<string, unknown> | null;
      if (refUsage && typeof refUsage === "object") {
        usage = refUsage;
      }
    } catch {
      /* agent may have closed; keep streamUsage fallback if present */
    }

    let input = 0;
    let output = 0;
    let cacheRead = 0;
    let cacheWrite = 0;
    let reasoning = 0;
    let reportedCost = 0;
    let contextTokens = 0;

    if (usage && typeof usage === "object") {
      input = num(usage.inputTokens ?? usage.input_tokens ?? usage.input);
      output = num(usage.outputTokens ?? usage.output_tokens ?? usage.output);
      cacheRead = num(
        usage.cachedInputTokens ??
          usage.cacheReadTokens ??
          usage.cache_read_input_tokens ??
          usage.cacheRead,
      );
      cacheWrite = num(
        usage.cacheWriteTokens ?? usage.cache_creation_input_tokens ?? usage.cacheWrite,
      );
      reasoning = num(usage.reasoningTokens ?? usage.reasoning_tokens ?? usage.reasoning);
      reportedCost = num(usage.totalCostUsd ?? usage.costUsd ?? usage.cost_usd ?? usage.cost);
      contextTokens =
        num(
          usage.contextWindowUsedTokens ??
            usage.contextTokens ??
            usage.contextUsed ??
            usage.totalInputTokens,
        ) || input + cacheRead + cacheWrite;
    }

    const startedAt = tracker?.startedAt ?? now;
    const durationMs = Math.max(1, now - startedAt);
    const ttftMs =
      tracker?.firstTokenAt != null ? Math.max(1, tracker.firstTokenAt - startedAt) : null;
    const ttfatMs =
      tracker?.firstAnswerAt != null ? Math.max(1, tracker.firstAnswerAt - startedAt) : null;
    const toolDurationMs = tracker?.toolDurationMs ?? 0;
    const netGenMs = Math.max(
      100,
      durationMs - toolDurationMs - (ttftMs != null ? ttftMs : 0),
    );
    const tps = computeTps(output, netGenMs);

    const tid = turnId || tracker?.turnId || `live-${startedAt}`;
    const record: StoredLiveTurn = {
      turnKey: `${agent.id}:${tid}`,
      agentId: agent.id,
      workspaceId: agent.workspaceId,
      parentAgentId: agent.parentAgentId,
      turnId: tid,
      sessionId,
      provider: agent.provider,
      model,
      thinkingLevel,
      cwd: agent.cwd,
      promptPreview: tracker?.promptPreview ?? "",
      startedAt,
      firstTokenAt: tracker?.firstTokenAt ?? null,
      firstAnswerAt: tracker?.firstAnswerAt ?? null,
      endedAt: now,
      ttftMs,
      ttfatMs,
      durationMs,
      toolDurationMs,
      toolCount: tracker?.toolCount ?? 0,
      input,
      output,
      cacheRead,
      cacheWrite,
      reasoning,
      reportedCostUsd: reportedCost,
      contextTokens,
      tps,
      compacted: tracker?.compacted ?? false,
      outcome: outcome.kind,
    };

    try {
      this.store.upsertLiveTurn(record);
    } catch {
      /* ignore write error */
    }

    this.emit({
      kind: "telemetry_updated",
      ts: now,
      workspaceId: agent.workspaceId,
      agentId: agent.id,
      activeTurns: this.getActiveTurns(),
    });
  }

  onAgentClosed(agentId: string): void {
    this.releaseAgent(agentId);
  }

  private releaseAgent(agentId: string): void {
    const prev = this.active.get(agentId);
    if (!prev) return;
    prev.unsubscribe?.();
    this.active.delete(agentId);
  }

  cleanupAll(): void {
    for (const id of [...this.active.keys()]) {
      this.releaseAgent(id);
    }
  }
}
