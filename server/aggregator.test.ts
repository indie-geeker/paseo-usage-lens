import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DashboardQuerySchema, StudioSettingsSchema } from "../shared/contracts";
import {
  buildDashboardReport,
  buildWorkspaceTelemetry,
  detectCacheBusts,
  enrichCalls,
  formatExportReport,
} from "./aggregator";
import { LiveTelemetryCollector } from "./live-telemetry";
import { PaseoBridge, type PaseoServerApi, type PaseoTopologySnapshot } from "./paseo-bridge";
import { readNewLines } from "./scanners/util";
import { UsageStudioService } from "./service";
import { StudioStore, type StoredCallRow, type StoredLiveTurn } from "./sqlite";

function emptyTopology(): PaseoTopologySnapshot {
  return {
    fetchedAt: Date.now(),
    workspacesById: new Map([
      [
        "ws_1",
        {
          id: "ws_1",
          projectId: "p_1",
          projectName: "AlphaRepo",
          directory: "/work/alpha",
          title: "Refactor auth flow",
          branch: "feat/auth",
          status: "idle",
          archivedAt: null,
        },
      ],
    ]),
    workspacesByDir: new Map(),
    agentsById: new Map([
      [
        "ag_main",
        {
          id: "ag_main",
          workspaceId: "ws_1",
          parentAgentId: null,
          provider: "claude",
          model: "claude-sonnet-4-5",
          thinkingOptionId: "high",
          cwd: "/work/alpha",
          title: "Main Auth Agent",
          sessionId: "sess_main",
          createdAt: 1000,
          lastActivityAt: 5000,
          status: "idle",
        },
      ],
      [
        "ag_sub",
        {
          id: "ag_sub",
          workspaceId: "ws_1",
          parentAgentId: "ag_main",
          provider: "claude",
          model: "claude-haiku-4-5",
          thinkingOptionId: null,
          cwd: "/work/alpha",
          title: "Subagent Reviewer",
          sessionId: "sess_sub",
          createdAt: 2000,
          lastActivityAt: 4000,
          status: "idle",
        },
      ],
    ]),
    agentsBySessionId: new Map(),
    historicalTimingsByAgent: new Map(),
    compactionTimestampsByAgent: new Map(),
    switchTimestampsByAgent: new Map(),
  };
}

test("sqlite store + enrichment + TTFT fidelity + cache bust diagnostics + task tree", () => {
  const dir = mkdtempSync(join(tmpdir(), "studio-test-"));
  const dbPath = join(dir, "studio.db");
  const store = new StudioStore(dbPath);
  assert.equal(store.open(), true);

  try {
    const now = Date.UTC(2026, 11, 20, 12, 0, 0);
    const topology = emptyTopology();
    for (const ag of topology.agentsById.values()) {
      if (ag.sessionId) topology.agentsBySessionId.set(ag.sessionId, ag);
    }

    const calls: StoredCallRow[] = [
      {
        callKey: "claude:m1",
        ts: now - 600_000,
        provider: "claude",
        model: "claude-sonnet-4-5",
        thinkingLevel: "high",
        sessionId: "sess_main",
        parentSessionId: null,
        isSubagent: false,
        cwd: "/work/alpha",
        promptPreview: "Refactor auth middleware",
        input: 1000,
        output: 800,
        cacheRead: 40_000,
        cacheWrite: 2000,
        cacheWriteLong: 0,
        reasoning: 300,
        reportedCostUsd: 0,
        ttftMs: 2400,
        ttfatMs: null,
        durationMs: 9000,
        toolDurationMs: null,
        toolCount: 0,
        tps: 88.8,
        speedFidelity: "estimated",
        compacted: false,
        sourceFile: "/tmp/a.jsonl",
      },
      // 10 minutes later -> idle TTL bust!
      {
        callKey: "claude:m2",
        ts: now - 60_000,
        provider: "claude",
        model: "claude-sonnet-4-5",
        thinkingLevel: "high",
        sessionId: "sess_main",
        parentSessionId: null,
        isSubagent: false,
        cwd: "/work/alpha",
        promptPreview: "Add unit tests",
        input: 5000,
        output: 1200,
        cacheRead: 1000,
        cacheWrite: 38_000,
        cacheWriteLong: 0,
        reasoning: 400,
        reportedCostUsd: 0,
        ttftMs: 3100,
        ttfatMs: null,
        durationMs: 12000,
        toolDurationMs: null,
        toolCount: 0,
        tps: 100,
        speedFidelity: "estimated",
        compacted: false,
        sourceFile: "/tmp/a.jsonl",
      },
      // Subagent call in same workspace
      {
        callKey: "claude:s1",
        ts: now - 300_000,
        provider: "claude",
        model: "claude-haiku-4-5",
        thinkingLevel: null,
        sessionId: "sess_sub",
        parentSessionId: "sess_main",
        isSubagent: true,
        cwd: "/work/alpha",
        promptPreview: "Check edge cases",
        input: 1500,
        output: 600,
        cacheRead: 10_000,
        cacheWrite: 500,
        cacheWriteLong: 0,
        reasoning: 0,
        reportedCostUsd: 0,
        ttftMs: 850,
        ttfatMs: null,
        durationMs: 2500,
        toolDurationMs: null,
        toolCount: 0,
        tps: 240,
        speedFidelity: "estimated",
        compacted: false,
        sourceFile: "/tmp/sub.jsonl",
      },
    ];

    // Idempotent upsert (writing twice must not duplicate rows)
    store.upsertCalls(calls);
    store.upsertCalls(calls);

    // Live exact telemetry overrides call m2's TTFT with exact streaming measurement
    const liveTurn: StoredLiveTurn = {
      turnKey: "ag_main:turn_2",
      agentId: "ag_main",
      workspaceId: "ws_1",
      parentAgentId: null,
      turnId: "turn_2",
      sessionId: "sess_main",
      provider: "claude",
      model: "claude-sonnet-4-5",
      thinkingLevel: "high",
      cwd: "/work/alpha",
      promptPreview: "Add unit tests",
      startedAt: now - 72_000,
      firstTokenAt: now - 70_800,
      firstAnswerAt: now - 68_000,
      endedAt: now - 60_000,
      ttftMs: 1200,
      ttfatMs: 4000,
      durationMs: 12_000,
      toolDurationMs: 2000,
      toolCount: 2,
      input: 5000,
      output: 1200,
      cacheRead: 1000,
      cacheWrite: 38_000,
      reasoning: 400,
      reportedCostUsd: 0,
      contextTokens: 44_000,
      tps: 136.4,
      compacted: false,
      outcome: "completed",
    };
    store.upsertLiveTurn(liveTurn);

    const storedCalls = store.queryCalls(now - 3_600_000, now + 60_000);
    assert.equal(storedCalls.length, 3);
    const storedLive = store.queryLiveTurns(now - 3_600_000, now + 60_000);
    assert.equal(storedLive.length, 1);

    const settings = StudioSettingsSchema.parse({});
    const enriched = enrichCalls(storedCalls, storedLive, topology, settings, {});
    assert.equal(enriched.length, 3);

    // m2 must be upgraded to exact live TTFT = 1200ms
    const m2 = enriched.find((c) => c.id === "claude:m2")!;
    assert.equal(m2.speedFidelity, "exact");
    assert.equal(m2.ttftMs, 1200);
    assert.equal(m2.ttfatMs, 4000);
    assert.equal(m2.workspaceId, "ws_1");

    // Cache bust detection must spot m1 -> m2 TTL expiry drop
    const busts = detectCacheBusts(enriched, topology);
    assert.equal(busts.events.length, 1);
    assert.equal(busts.events[0]!.reason, "ttl_expired");

    // Full report builds 5-level task hierarchy + exact speed filter + exports
    const query = DashboardQuerySchema.parse({ range: "24h" });
    const report = buildDashboardReport({
      query,
      allCalls: enriched,
      topology,
      settings,
      rateTableStatus: { source: "builtin", fetchedAt: null, modelCount: 50 },
      scanning: false,
      scanProgress: { done: 8, total: 8 },
      liveActiveTurns: [],
      quotas: { fetchedAt: new Date(now).toISOString(), providers: [] },
      sources: [],
      nowMs: now,
    });

    assert.equal(report.totals.requests, 3);
    assert.equal(report.speed.exactSampleCount, 1);
    assert.equal(report.speed.estimatedSampleCount, 2);
    assert.equal(report.tasks.length, 1);
    assert.equal(report.tasks[0]!.workspaceId, "ws_1");
    assert.equal(report.tasks[0]!.subagentCount, 1);
    assert.equal(report.tasks[0]!.sessions.length, 2);
    assert.ok(report.tasks[0]!.subagentTokens > 0);
    assert.equal(report.models.length, 2);

    // Exact-only filter restricts TTFT stats strictly to exact live turn
    const exactReport = buildDashboardReport({
      query: { ...query, speedFilter: "exact" },
      allCalls: enriched,
      topology,
      settings,
      rateTableStatus: { source: "builtin", fetchedAt: null, modelCount: 50 },
      scanning: false,
      scanProgress: { done: 8, total: 8 },
      liveActiveTurns: [],
      quotas: { fetchedAt: new Date(now).toISOString(), providers: [] },
      sources: [],
      nowMs: now,
    });
    assert.equal(exactReport.speed.sampleCount, 1);
    assert.equal(exactReport.speed.p50TtftMs, 1200);

    // Exports work cleanly
    const csv = formatExportReport("csv", report);
    assert.ok(csv.content.includes("claude-sonnet-4-5"));
    const md = formatExportReport("markdown", report);
    assert.ok(md.content.includes("Refactor auth flow"));

    // TimeSeries buckets include real byModelCached and byModelReqs
    const totalReqsFromBuckets = report.series.reduce(
      (s, b) => s + Object.values(b.byModelReqs).reduce((a, v) => a + v, 0),
      0,
    );
    assert.equal(totalReqsFromBuckets, 3);
    assert.equal(report.cacheBustTotalCount, 1);
    assert.equal(report.cacheBustReasonCounts.ttl_expired, 1);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("regression: LiveTelemetryCollector unwraps AgentStream event.item, canceled tools, and AgentUsage.totalCostUsd", async () => {
  const dir = mkdtempSync(join(tmpdir(), "studio-live-test-"));
  const store = new StudioStore(join(dir, "live.db"));
  assert.equal(store.open(), true);

  try {
    const collector = new LiveTelemetryCollector(store);
    let streamHandler: ((ev: unknown) => void) | null = null;
    const fakePaseo = {
      agents: {
        ref: () => ({
          runtimeInfo: { model: "claude-sonnet-4-5", thinkingOptionId: "high", sessionId: "sess_live" },
          lastUsage: {
            inputTokens: 1200,
            cachedInputTokens: 9000,
            outputTokens: 600,
            totalCostUsd: 0.42,
            contextWindowUsedTokens: 10_200,
          },
          refresh: async () => null,
          timeline: {
            subscribe: (fn: (ev: unknown) => void) => {
              streamHandler = fn;
              return () => {};
            },
          },
        }),
      },
    } as unknown as PaseoServerApi;

    const hookAgent = {
      id: "ag_live",
      workspaceId: "ws_live",
      parentAgentId: null,
      provider: "claude",
      cwd: "/work/demo",
      title: "Live Agent",
      background: false,
      metadata: {},
    };

    await collector.onTurnBefore(hookAgent, "turn_1", fakePaseo);
    assert.ok(streamHandler !== null);
    const t0 = collector.getActiveTurns()[0]!.startedAt;

    // Emit canonical Paseo AgentStreamMessage payloads
    collector.ingestStreamEventForTest(
      "ag_live",
      {
        agentId: "ag_live",
        event: { type: "timeline", turnId: "turn_1", provider: "claude", item: { type: "user_message", text: "Fix bug" } },
      },
      t0 + 50,
    );
    collector.ingestStreamEventForTest(
      "ag_live",
      {
        agentId: "ag_live",
        event: { type: "timeline", turnId: "turn_1", provider: "claude", item: { type: "reasoning", text: "Thinking..." } },
      },
      t0 + 350,
    );
    collector.ingestStreamEventForTest(
      "ag_live",
      {
        agentId: "ag_live",
        event: { type: "timeline", turnId: "turn_1", provider: "claude", item: { type: "tool_call", callId: "c1", status: "running" } },
      },
      t0 + 500,
    );
    collector.ingestStreamEventForTest(
      "ag_live",
      {
        agentId: "ag_live",
        event: { type: "timeline", turnId: "turn_1", provider: "claude", item: { type: "tool_call", callId: "c1", status: "canceled" } },
      },
      t0 + 900,
    );
    collector.ingestStreamEventForTest(
      "ag_live",
      {
        agentId: "ag_live",
        event: { type: "timeline", turnId: "turn_1", provider: "claude", item: { type: "assistant_message", text: "Done!" } },
      },
      t0 + 1200,
    );

    await collector.onTurnAfter(hookAgent, "turn_1", { kind: "completed" }, fakePaseo);
    const saved = store.queryLiveTurnsSince(t0 - 1000);
    assert.equal(saved.length, 1);
    const row = saved[0]!;
    assert.equal(row.ttftMs, 350);
    assert.equal(row.ttfatMs, 1200);
    assert.equal(row.toolCount, 1);
    assert.equal(row.toolDurationMs, 400);
    assert.equal(row.reportedCostUsd, 0.42);
    assert.equal(row.contextTokens, 10_200);
    assert.equal(row.promptPreview, "Fix bug");
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("regression: readNewLines preserves partial trailing JSON line, 1-to-1 liveTurn matching, and sibling workspace isolation", async () => {
  const dir = mkdtempSync(join(tmpdir(), "studio-scan-test-"));
  try {
    // 1. Partial line without newline must not advance offset past the partial line
    const jsonl = join(dir, "live.jsonl");
    writeFileSync(jsonl, '{"ok":1}\n{"ok":2,"par', "utf8");
    const firstLines: string[] = [];
    const r1 = await readNewLines(jsonl, 0, (l) => firstLines.push(l));
    assert.ok(r1 && !("error" in r1));
    assert.deepEqual(firstLines, ['{"ok":1}']);
    assert.equal(r1.offset, Buffer.byteLength('{"ok":1}\n', "utf8"));

    appendFileSync(jsonl, 'tial":true}\n', "utf8");
    const secondLines: string[] = [];
    const r2 = await readNewLines(jsonl, r1.offset, (l) => secondLines.push(l));
    assert.ok(r2 && !("error" in r2));
    assert.deepEqual(secondLines, ['{"ok":2,"partial":true}']);

    // 2. 1-to-1 liveTurn matching never duplicates reportedCostUsd or exact TTFT onto 2 calls
    const now = Date.UTC(2026, 11, 20, 15, 0, 0);
    const topo = emptyTopology();
    topo.workspacesById.set("ws_2", {
      id: "ws_2",
      projectId: "p_1",
      projectName: "AlphaRepo",
      directory: "/work/alpha", // Same repo dir as ws_1!
      title: "Sibling workspace",
      branch: "feat/other",
      status: "idle",
      archivedAt: null,
    });
    topo.agentsById.set("ag_other", {
      id: "ag_other",
      workspaceId: "ws_2",
      parentAgentId: null,
      provider: "claude",
      model: "claude-sonnet-4-5",
      thinkingOptionId: null,
      cwd: "/work/alpha",
      title: "Other Agent",
      sessionId: "sess_other",
      createdAt: 1000,
      lastActivityAt: 5000,
      status: "idle",
    });
    for (const ag of topo.agentsById.values()) {
      if (ag.sessionId) topo.agentsBySessionId.set(ag.sessionId, ag);
    }

    const rawCalls: StoredCallRow[] = [
      {
        callKey: "c1",
        ts: now - 5000,
        provider: "claude",
        model: "claude-sonnet-4-5",
        thinkingLevel: null,
        sessionId: "sess_main",
        parentSessionId: null,
        isSubagent: false,
        cwd: "/work/alpha",
        promptPreview: "Step 1",
        input: 1000,
        output: 500,
        cacheRead: 0,
        cacheWrite: 0,
        cacheWriteLong: 0,
        reasoning: 0,
        reportedCostUsd: 0,
        ttftMs: null,
        ttfatMs: null,
        durationMs: null,
        toolDurationMs: null,
        toolCount: 0,
        tps: null,
        speedFidelity: "none",
        compacted: false,
        sourceFile: null,
      },
      {
        callKey: "c2",
        ts: now - 1000,
        provider: "claude",
        model: "claude-sonnet-4-5",
        thinkingLevel: null,
        sessionId: "sess_main",
        parentSessionId: null,
        isSubagent: false,
        cwd: "/work/alpha",
        promptPreview: "Step 2",
        input: 1000,
        output: 500,
        cacheRead: 0,
        cacheWrite: 0,
        cacheWriteLong: 0,
        reasoning: 0,
        reportedCostUsd: 0,
        ttftMs: null,
        ttfatMs: null,
        durationMs: null,
        toolDurationMs: null,
        toolCount: 0,
        tps: null,
        speedFidelity: "none",
        compacted: false,
        sourceFile: null,
      },
      {
        callKey: "c_sibling",
        ts: now - 2000,
        provider: "claude",
        model: "claude-sonnet-4-5",
        thinkingLevel: null,
        sessionId: "sess_other",
        parentSessionId: null,
        isSubagent: false,
        cwd: "/work/alpha",
        promptPreview: "Sibling call",
        input: 9999,
        output: 1000,
        cacheRead: 0,
        cacheWrite: 0,
        cacheWriteLong: 0,
        reasoning: 0,
        reportedCostUsd: 0,
        ttftMs: null,
        ttfatMs: null,
        durationMs: null,
        toolDurationMs: null,
        toolCount: 0,
        tps: null,
        speedFidelity: "none",
        compacted: false,
        sourceFile: null,
      },
    ];
    const singleLive: StoredLiveTurn[] = [
      {
        turnKey: "ag_main:t1",
        agentId: "ag_main",
        workspaceId: "ws_1",
        parentAgentId: null,
        turnId: "t1",
        sessionId: "sess_main",
        provider: "claude",
        model: "claude-sonnet-4-5",
        thinkingLevel: null,
        cwd: "/work/alpha",
        promptPreview: "",
        startedAt: now - 3000,
        firstTokenAt: now - 2500,
        firstAnswerAt: now - 2400,
        endedAt: now - 1000,
        ttftMs: 500,
        ttfatMs: 600,
        durationMs: 2000,
        toolDurationMs: 0,
        toolCount: 0,
        input: 1000,
        output: 500,
        cacheRead: 0,
        cacheWrite: 0,
        reasoning: 0,
        reportedCostUsd: 0.5,
        contextTokens: 1000,
        tps: 250,
        compacted: false,
        outcome: "completed",
      },
    ];

    const enriched = enrichCalls(rawCalls, singleLive, topo, StudioSettingsSchema.parse({}), {});
    const exactRows = enriched.filter((c) => c.speedFidelity === "exact");
    assert.equal(exactRows.length, 1);
    assert.equal(exactRows[0]!.id, "c2");
    assert.equal(exactRows[0]!.reportedCostUsd, 0.5);

    // 3. Sibling workspace telemetry isolation (same repo dir must NOT bleed ws_2 into ws_1)
    const ws1Tel = buildWorkspaceTelemetry("ws_1", "all", enriched, topo, [], now);
    assert.equal(ws1Tel.totals.requests, 2);
    const ws2Tel = buildWorkspaceTelemetry("ws_2", "all", enriched, topo, [], now);
    assert.equal(ws2Tel.totals.requests, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("PaseoBridge: CLI-first quota snapshot preserves not_fetched Antigravity, refreshes directly by reportId, and falls back to SDK", async () => {
  const cliCalls: string[][] = [];
  const bridge = new PaseoBridge(async (args) => {
    cliCalls.push(args);
    if (args[0] === "ls") {
      assert.ok(!args.includes("--refresh"), "ls must never pass --refresh");
      return [
        {
          id: "codex:c1",
          sourceId: "codex",
          sourceLabel: "Codex",
          account: { label: "dev@example.com" },
          fetchedAt: "2026-12-22T03:12:10.000Z",
          report: {
            status: "available",
            planLabel: "plus",
            windows: [
              { id: "five_hour", label: "5-hour", usedPct: 0, remainingPct: 100, durationSeconds: 18000 },
            ],
          },
        },
        {
          id: "antigravity:a1",
          sourceId: "antigravity",
          sourceLabel: "Antigravity",
          account: {},
          fetchedAt: "2026-12-22T03:15:28.000Z",
          report: { status: "not_fetched" },
          refresh: "manual",
        },
      ];
    }
    if (args[0] === "inspect") {
      assert.ok(args.includes("--refresh"));
      assert.equal(args.at(-1), "antigravity:a1");
      return {
        id: "antigravity:a1",
        sourceId: "antigravity",
        sourceLabel: "Antigravity",
        account: { label: "dev@example.com" },
        fetchedAt: "2026-12-22T03:16:00.000Z",
        refresh: "manual",
        report: {
          status: "available",
          windows: [
            { id: "gemini-weekly", label: "Gemini · Weekly", usedPct: 15, remainingPct: 85, durationSeconds: 604800 },
            { id: "gemini-5h", label: "Gemini · 5h", usedPct: 5, remainingPct: 95, durationSeconds: 18000 },
          ],
        },
      };
    }
    throw new Error(`unexpected args: ${args.join(" ")}`);
  });

  // 1. Concurrent readQuotaSnapshot calls deduplicate to a single CLI ls call and sort alphabetically
  const [snap1, snap2] = await Promise.all([
    bridge.readQuotaSnapshot(null),
    bridge.readQuotaSnapshot(null),
  ]);
  assert.equal(cliCalls.length, 1);
  assert.equal(snap1.providers.length, 2);
  assert.equal(snap2.providers.length, 2);
  assert.equal(snap1.providers[0]!.providerId, "antigravity");
  assert.equal(snap1.providers[0]!.status, "not_fetched");
  assert.equal(snap1.providers[0]!.refreshMode, "manual");
  assert.equal(snap1.providers[0]!.reportId, "antigravity:a1");
  assert.equal(snap1.providers[1]!.providerId, "codex");

  // 2. Direct refresh by reportId invokes inspect --refresh directly without an extra ls call
  const refreshed = await bridge.refreshProviderQuota({
    reportId: "antigravity:a1",
    providerId: "antigravity",
    displayName: "Antigravity",
  });
  assert.equal(cliCalls.length, 2);
  assert.equal(cliCalls[1]![0], "inspect");
  assert.equal(refreshed.id, "antigravity:a1");
  assert.equal(refreshed.reportId, "antigravity:a1");
  assert.equal(refreshed.status, "available");
  assert.equal(refreshed.refreshMode, "manual");
  assert.equal(refreshed.accountLabel, "dev@example.com");
  assert.equal(refreshed.groups[0]!.windows[0]!.id, "gemini-5h");

  // 3. When CLI is unavailable, readQuotaSnapshot gracefully falls back to paseo.providers.listUsage()
  const fallbackBridge = new PaseoBridge(async () => {
    throw new Error("Paseo CLI is unavailable on this host.");
  });
  const fakePaseo = {
    providers: {
      listUsage: async () => ({
        fetchedAt: "2026-12-22T03:18:00.000Z",
        providers: [
          {
            providerId: "claude",
            displayName: "Claude (dev@example.com)",
            status: "available",
            planLabel: "Pro",
            windows: [{ id: "five_hour", label: "Session", usedPct: 10, remainingPct: 90, durationSeconds: 18000 }],
          },
        ],
      }),
    },
  } as unknown as PaseoServerApi;
  const fallbackSnap = await fallbackBridge.readQuotaSnapshot(fakePaseo);
  assert.equal(fallbackSnap.providers.length, 1);
  assert.equal(fallbackSnap.providers[0]!.providerId, "claude");
  assert.equal(fallbackSnap.providers[0]!.reportId, null);
});

test("manual history cleanup: storage stats, provider/date/all clear, re-import cutoff suppression & reset", async () => {
  const dir = mkdtempSync(join(tmpdir(), "studio-clear-test-"));
  const dbPath = join(dir, "usage-lens.db");
  const ratesPath = join(dir, "rates.json");
  const service = new UsageStudioService(null, null, dbPath, ratesPath);
  assert.equal(service.store.open(), true);

  const DAY = 86_400_000;
  const now = Date.UTC(2026, 11, 20, 12, 0, 0);
  const makeCall = (key: string, provider: string, ts: number): StoredCallRow => ({
    callKey: key,
    ts,
    provider,
    model: provider === "claude" ? "claude-sonnet-4-5" : "gpt-5.4",
    thinkingLevel: null,
    sessionId: `sess_${key}`,
    parentSessionId: null,
    isSubagent: false,
    cwd: "/work/demo",
    promptPreview: key,
    input: 1000,
    output: 500,
    cacheRead: 0,
    cacheWrite: 0,
    cacheWriteLong: 0,
    reasoning: 0,
    reportedCostUsd: 0.1,
    ttftMs: null,
    ttfatMs: null,
    durationMs: null,
    toolDurationMs: null,
    toolCount: 0,
    tps: null,
    speedFidelity: "none",
    compacted: false,
    sourceFile: `/tmp/${provider}.jsonl`,
  });
  const makeLive = (key: string, provider: string, startedAt: number): StoredLiveTurn => ({
    turnKey: key,
    agentId: `ag_${key}`,
    workspaceId: "ws_1",
    parentAgentId: null,
    turnId: key,
    sessionId: `sess_${key}`,
    provider,
    model: provider === "claude" ? "claude-sonnet-4-5" : "gpt-5.4",
    thinkingLevel: null,
    cwd: "/work/demo",
    promptPreview: key,
    startedAt,
    firstTokenAt: startedAt + 300,
    firstAnswerAt: startedAt + 500,
    endedAt: startedAt + 1200,
    ttftMs: 300,
    ttfatMs: 500,
    durationMs: 1200,
    toolDurationMs: 0,
    toolCount: 0,
    input: 1000,
    output: 500,
    cacheRead: 0,
    cacheWrite: 0,
    reasoning: 0,
    reportedCostUsd: 0.1,
    contextTokens: 1000,
    tps: 100,
    compacted: false,
    outcome: "completed",
  });

  try {
    const oldClaude = makeCall("claude:old", "claude", now - 45 * DAY);
    const midClaude = makeCall("claude:mid", "claude", now - 15 * DAY);
    const recentClaude = makeCall("claude:new", "claude", now - 2 * DAY);
    const oldCodex = makeCall("codex:old", "codex", now - 45 * DAY);
    const recentCodex = makeCall("codex:new", "codex", now - 1 * DAY);

    service.store.upsertCalls([oldClaude, midClaude, recentClaude, oldCodex, recentCodex]);
    service.store.upsertLiveTurn(makeLive("live:claude:old", "claude", now - 45 * DAY));
    service.store.upsertLiveTurn(makeLive("live:claude:new", "claude", now - 2 * DAY));
    service.store.upsertLiveTurn(makeLive("live:codex:old", "codex", now - 45 * DAY));
    service.store.setCheckpoint({
      filePath: "/tmp/claude.jsonl",
      provider: "claude",
      size: 100,
      mtimeMs: now,
      byteOffset: 100,
      metaJson: "{}",
      lastScanAt: now,
    });

    const pulseKinds: string[] = [];
    const unsub = service.subscribePulse((ev) => pulseKinds.push(ev.kind));

    // 1. Initial storage stats
    const initial = await service.getStorageStats();
    assert.equal(initial.totalCalls, 5);
    assert.equal(initial.totalLiveTurns, 3);
    assert.ok(initial.dbBytes > 0);
    assert.equal(initial.oldestTs, now - 45 * DAY);
    assert.equal(initial.newestTs, now - 1 * DAY);
    assert.equal(initial.globalCutoffMs, null);
    assert.deepEqual(initial.providerCutoffsMs, {});

    // 2. Provider-scoped older_than_30d cleanup with preventReimport=true
    const r1 = await service.clearHistory(
      { scope: "older_than_30d", provider: "claude", preventReimport: true, vacuum: true },
      now,
    );
    assert.equal(r1.ok, true);
    assert.equal(r1.deletedCalls, 1);
    assert.equal(r1.deletedLiveTurns, 1);
    assert.equal(r1.cutoffAppliedMs, now - 30 * DAY);
    assert.equal(r1.storage.totalCalls, 4);
    assert.equal(r1.storage.totalLiveTurns, 2);
    assert.equal(r1.storage.providerCutoffsMs.claude, now - 30 * DAY);
    assert.ok(pulseKinds.includes("telemetry_updated"));

    // Re-upserting the cleared old claude call must be suppressed, while newer claude & old codex succeed
    const suppressedCount = service.store.upsertCalls([
      oldClaude,
      makeCall("claude:fresh", "claude", now - 10 * DAY),
      makeCall("codex:older2", "codex", now - 60 * DAY),
    ]);
    assert.equal(suppressedCount, 2);
    assert.equal(
      service.store.queryAllCallsSince(0).some((r) => r.callKey === "claude:old"),
      false,
    );

    // 3. before_date validation rejects missing beforeMs
    await assert.rejects(
      () =>
        service.clearHistory(
          { scope: "before_date", preventReimport: true, vacuum: false },
          now,
        ),
      /valid cutoff date/i,
    );

    // 4. Global before_date cleanup clears across providers and prunes lower per-provider cutoff
    const beforeMs = now - 12 * DAY;
    const r2 = await service.clearHistory(
      { scope: "before_date", beforeMs, preventReimport: true, vacuum: true },
      now,
    );
    // Remaining before this: claude:mid (-15d), claude:fresh (-10d), claude:new (-2d),
    // codex:older2 (-60d), codex:old (-45d), codex:new (-1d)
    assert.equal(r2.deletedCalls, 3);
    assert.equal(r2.deletedLiveTurns, 1);
    assert.equal(r2.storage.globalCutoffMs, beforeMs);
    assert.deepEqual(r2.storage.providerCutoffsMs, {});
    assert.equal(r2.storage.totalCalls, 3);
    assert.equal(r2.storage.totalLiveTurns, 1);

    // 5. Clear ALL with preventReimport=true removes everything and sets global cutoff = now
    const r3 = await service.clearHistory(
      { scope: "all", preventReimport: true, vacuum: true },
      now,
    );
    assert.equal(r3.deletedCalls, 3);
    assert.equal(r3.deletedLiveTurns, 1);
    assert.equal(r3.cutoffAppliedMs, now);
    assert.equal(r3.storage.totalCalls, 0);
    assert.equal(r3.storage.totalLiveTurns, 0);
    assert.equal(r3.storage.oldestTs, null);
    assert.equal(r3.storage.newestTs, null);
    assert.equal(r3.storage.globalCutoffMs, now);

    // Any old record re-import is blocked until cutoff is reset
    assert.equal(service.store.upsertCalls([recentClaude, recentCodex]), 0);

    // 6. Resetting cutoff (without rescan) clears watermarks + scan_files and allows re-import again
    const resetRes = await service.resetHistoryCutoff(undefined, false);
    assert.equal(resetRes.ok, true);
    assert.equal(resetRes.storage.globalCutoffMs, null);
    assert.deepEqual(resetRes.storage.providerCutoffsMs, {});
    assert.equal(service.store.getCheckpoint("/tmp/claude.jsonl"), null);
    assert.equal(service.store.upsertCalls([oldClaude, recentCodex]), 2);

    // 7. Clear ALL with preventReimport=false deletes rows without setting any cutoff
    const r4 = await service.clearHistory(
      { scope: "all", preventReimport: false, vacuum: true },
      now,
    );
    assert.equal(r4.deletedCalls, 2);
    assert.equal(r4.cutoffAppliedMs, null);
    assert.equal(r4.storage.globalCutoffMs, null);
    assert.equal(service.store.upsertCalls([oldClaude]), 1);

    unsub();
  } finally {
    service.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
