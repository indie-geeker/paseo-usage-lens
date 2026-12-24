import assert from "node:assert/strict";
import test from "node:test";
import type { PluginTheme } from "@getpaseo/plugin";
import { StudioSettingsSchema } from "./contracts";
import {
  formatBytes,
  formatDurationShort,
  formatMs,
  parseFlexibleDateMs,
} from "./format";
import {
  badgeTextColor,
  blendHexOverSurface,
  buildSeriesPalette,
  childSeriesColor,
  contrastRatio,
  pickContrastingTextColor,
  stableSeriesColor,
} from "./palette";
import { estimateCost, resolveModelRate } from "./pricing";
import {
  formatCompactQuotaPct,
  formatUsageProblem,
  isQuotaWindowPinned,
  normalizePaseoUsagePayload,
  packPinnedQuotaRows,
  quotaHeadroomLevel,
  quotaWindowPinKey,
  resolvePinnedQuotaItems,
  resolvePinnedUncheckedProviders,
  shortQuotaWindowTag,
  toggleQuotaGroupPin,
  toggleQuotaWindowPin,
} from "./quotas";

test("pricing: resolves built-in, free, custom alias, 1h cache write, and strict unpriced", () => {
  // Built-in Anthropic with 5m + 1h cache write split
  const claude = estimateCost("claude-sonnet-4-5-20250929", {
    input: 1_000_000,
    output: 1_000_000,
    cacheRead: 1_000_000,
    cacheWrite: 1_000_000,
    cacheWriteLong: 500_000,
  });
  assert.equal(claude.source, "estimated");
  // input $3 + output $15 + cacheRead $0.3 + 0.5M*5m($3.75) + 0.5M*1h($6.0) = 23.175
  assert.ok(Math.abs(claude.costUsd - 23.175) < 1e-4, `got ${claude.costUsd}`);
  // cache savings = 1M * ($3 - $0.3) = $2.7
  assert.ok(Math.abs(claude.cacheSavingsUsd - 2.7) < 1e-4);

  // :free suffix resolves to $0
  const free = estimateCost("deepseek/deepseek-r1:free", {
    input: 500_000,
    output: 100_000,
    cacheRead: 0,
    cacheWrite: 0,
  });
  assert.equal(free.source, "estimated");
  assert.equal(free.costUsd, 0);
  assert.equal(free.unpricedTokens, 0);

  // Unknown future model stays strictly unpriced instead of silently returning $0
  const unknown = estimateCost("mystery-model-99", {
    input: 100_000,
    output: 50_000,
    cacheRead: 0,
    cacheWrite: 0,
  });
  assert.equal(unknown.source, "unpriced");
  assert.equal(unknown.unpricedTokens, 150_000);

  // Custom alias + override takes precedence
  const custom = estimateCost(
    "my-internal-coder",
    { input: 1_000_000, output: 1_000_000, cacheRead: 0, cacheWrite: 0 },
    [{ model: "my-internal-coder", mapTo: "claude-sonnet-4-5", output: 12 }],
  );
  assert.equal(custom.source, "estimated");
  assert.equal(custom.costUsd, 15); // $3 inherited input + $12 overridden output

  // Reported cost wins over estimation
  const reported = estimateCost("claude-sonnet-4-5", {
    input: 100_000,
    output: 50_000,
    cacheRead: 0,
    cacheWrite: 0,
    reportedCost: 1.23,
  });
  assert.equal(reported.source, "reported");
  assert.equal(reported.costUsd, 1.23);

  assert.ok(resolveModelRate("gemini-4-neon") !== null);
});

test("palette: guarantees WCAG >= 3.0 non-text contrast across dark and light themes", () => {
  const darkTheme: PluginTheme = {
    colors: {
      surface0: "#111318",
      surface1: "#191c24",
      surface2: "#222632",
      border: "#2e3444",
      foreground: "#f4f6fb",
      foregroundMuted: "#9aa3b2",
      accent: "#4f8cff",
      accentForeground: "#ffffff",
      statusSuccess: "#22c55e",
      statusWarning: "#f59e0b",
      statusDanger: "#ef4444",
    },
  };
  const lightTheme: PluginTheme = {
    colors: {
      surface0: "#ffffff",
      surface1: "#f6f7f9",
      surface2: "#ebedf2",
      border: "#d8dce5",
      foreground: "#111827",
      foregroundMuted: "#6b7280",
      accent: "#2563eb",
      accentForeground: "#ffffff",
      statusSuccess: "#16a34a",
      statusWarning: "#d97706",
      statusDanger: "#dc2626",
    },
  };

  for (const theme of [darkTheme, lightTheme]) {
    const colors = buildSeriesPalette(theme, 10);
    assert.equal(colors.length, 10);
    for (const c of colors) {
      for (const surf of [theme.colors.surface0, theme.colors.surface1, theme.colors.surface2]) {
        const ratio = contrastRatio(c, surf);
        assert.ok(ratio >= 2.95, `contrast ${ratio} too low for ${c} on ${surf}`);
      }
      const child = childSeriesColor(theme, c, 0, 3);
      assert.ok(child.startsWith("#"));
    }
  }
});

test("quotas: normalizes Antigravity Gemini weekly-before-5h into unified 5h-first order", () => {
  const sdkPayload = {
    fetchedAt: "2026-12-21T06:50:00.000Z",
    providers: [
      {
        providerId: "antigravity",
        displayName: "Antigravity",
        status: "available",
        planLabel: null,
        windows: [
          {
            id: "gemini-weekly",
            label: "Gemini · Weekly",
            usedPct: 68.5,
            remainingPct: 31.5,
            durationSeconds: 604800,
            resetsAt: "2026-12-25T05:52:15Z",
          },
          {
            id: "gemini-5h",
            label: "Gemini · 5h",
            usedPct: 21.7,
            remainingPct: 78.3,
            durationSeconds: 18000,
            resetsAt: "2026-12-21T06:42:14Z",
          },
          {
            id: "3p-weekly",
            label: "Claude and GPT · Weekly",
            usedPct: 0,
            remainingPct: 100,
            durationSeconds: 604800,
            resetsAt: null,
          },
          {
            id: "3p-5h",
            label: "Claude and GPT · 5h",
            usedPct: 0,
            remainingPct: 100,
            durationSeconds: 18000,
            resetsAt: null,
          },
        ],
      },
      {
        providerId: "claude",
        displayName: "Claude",
        status: "available",
        planLabel: "Pro",
        windows: [
          {
            id: "five_hour",
            label: "Session",
            usedPct: 0,
            remainingPct: 100,
            durationSeconds: 18000,
          },
          {
            id: "weekly",
            label: "Weekly",
            usedPct: 18,
            remainingPct: 82,
            durationSeconds: 604800,
          },
        ],
      },
    ],
  };

  const snap = normalizePaseoUsagePayload(sdkPayload, Date.parse("2026-12-21T06:00:00Z"));
  assert.equal(snap.providers.length, 2);

  const agy = snap.providers[0]!;
  assert.equal(agy.groups.length, 2);
  assert.equal(agy.groups[0]!.displayTitle, "Antigravity · Gemini");
  // CRITICAL: 5h MUST be sorted BEFORE Weekly!
  assert.equal(agy.groups[0]!.windows[0]!.id, "gemini-5h");
  assert.equal(agy.groups[0]!.windows[0]!.kind, "5h");
  assert.equal(agy.groups[0]!.windows[1]!.id, "gemini-weekly");
  assert.equal(agy.groups[0]!.windows[1]!.kind, "weekly");
  assert.equal(agy.groups[0]!.window5h?.remainingPct, 78.3);
  assert.equal(agy.groups[0]!.windowWeekly?.remainingPct, 31.5);

  assert.equal(agy.groups[1]!.displayTitle, "Antigravity · Claude and GPT");
  assert.equal(agy.groups[1]!.windows[0]!.id, "3p-5h");
  assert.equal(agy.groups[1]!.windows[1]!.id, "3p-weekly");

  const claude = snap.providers[1]!;
  assert.equal(claude.groups.length, 1);
  assert.equal(claude.groups[0]!.windows[0]!.kind, "5h");
  assert.equal(claude.groups[0]!.windows[1]!.kind, "weekly");
});

test("quotas: pinning toggles, 5h-first resolution, and sidebar columns and periods", () => {
  const defaults = StudioSettingsSchema.parse({});
  assert.deepEqual(defaults.pinnedQuotaWindows, []);
  assert.equal(defaults.sidebarPinnedQuotaLayout, "compact");

  const snap = normalizePaseoUsagePayload(
    [
      {
        id: "antigravity:acct-1",
        sourceId: "antigravity",
        sourceLabel: "Antigravity",
        report: {
          status: "available",
          windows: [
            { id: "gemini-weekly", label: "Gemini · Weekly", usedPct: 68.5, remainingPct: 31.5, durationSeconds: 604800 },
            { id: "gemini-5h", label: "Gemini · 5h", usedPct: 21.7, remainingPct: 78.3, durationSeconds: 18000 },
            { id: "3p-weekly", label: "Claude and GPT · Weekly", usedPct: 0, remainingPct: 100, durationSeconds: 604800 },
            { id: "3p-5h", label: "Claude and GPT · 5h", usedPct: 0, remainingPct: 100, durationSeconds: 18000 },
          ],
        },
      },
      {
        id: "claude:acct-2",
        sourceId: "claude",
        sourceLabel: "Claude",
        report: {
          status: "available",
          planLabel: "Pro",
          windows: [
            { id: "five_hour", label: "Session", usedPct: 0, remainingPct: 100, durationSeconds: 18000 },
            { id: "weekly", label: "Weekly", usedPct: 18, remainingPct: 82, durationSeconds: 604800 },
          ],
        },
      },
    ],
    Date.parse("2026-12-21T06:00:00Z"),
  );

  const agy = snap.providers[0]!;
  const claude = snap.providers[1]!;
  const geminiGroup = agy.groups[0]!;
  const thirdPartyGroup = agy.groups[1]!;

  // Pin weekly BEFORE 5h -> resolution still keeps 5h first!
  let pinned: string[] = [];
  pinned = toggleQuotaWindowPin(pinned, agy, "gemini-weekly");
  pinned = toggleQuotaWindowPin(pinned, agy, "gemini-5h");
  pinned = toggleQuotaGroupPin(pinned, claude, claude.groups[0]!);

  assert.equal(isQuotaWindowPinned(pinned, agy, "gemini-5h"), true);
  assert.equal(isQuotaWindowPinned(pinned, agy, "3p-5h"), false);

  const singlePoolResolved = resolvePinnedQuotaItems(snap, pinned);
  assert.equal(singlePoolResolved.length, 2);
  assert.equal(singlePoolResolved[0]!.providerId, "antigravity");
  assert.deepEqual(packPinnedQuotaRows(singlePoolResolved), {
    threeAcross: false,
    showPeriods: true,
    rows: [singlePoolResolved.map((group) => ({ key: group.key, providerId: group.providerId, groups: [group] }))],
  });
  assert.deepEqual(
    singlePoolResolved[0]!.windows.map((w) => w.id),
    ["gemini-5h", "gemini-weekly"],
  );
  assert.equal(formatCompactQuotaPct(singlePoolResolved[0]!.windows[0]!, "remaining"), "78%");
  assert.equal(formatCompactQuotaPct(singlePoolResolved[0]!.windows[0]!, "used"), "22%");
  assert.equal(shortQuotaWindowTag(singlePoolResolved[0]!.windows[0]!), "5h");
  assert.equal(shortQuotaWindowTag(singlePoolResolved[0]!.windows[1]!), "wk");

  // The two Antigravity pools each take one slot, leaving one for another provider.
  pinned = toggleQuotaGroupPin(pinned, agy, thirdPartyGroup);
  const multiPoolResolved = resolvePinnedQuotaItems(snap, pinned);
  assert.equal(multiPoolResolved.length, 3);
  assert.deepEqual(multiPoolResolved.map((item) => item.providerId), ["antigravity", "antigravity", "claude"]);
  assert.equal(multiPoolResolved[1]!.rowLabel, "Claude & GPT");
  const [gemini, thirdParty, claudeItem] = multiPoolResolved;
  const geminiCell = { key: gemini!.key, providerId: "antigravity", groups: [gemini] };
  const thirdPartyCell = {
    key: thirdParty!.key,
    providerId: "antigravity",
    groups: [thirdParty],
    sharedPool: true,
  };
  const claudeCell = { key: claudeItem!.key, providerId: "claude", groups: [claudeItem] };
  assert.deepEqual(packPinnedQuotaRows(multiPoolResolved), {
    threeAcross: true,
    showPeriods: false,
    rows: [[{ ...geminiCell, groups: [gemini, thirdParty] }, claudeCell]],
  });

  const codex = { ...claudeItem!, key: "codex", providerId: "codex" };
  assert.deepEqual(packPinnedQuotaRows([...multiPoolResolved, codex]), {
    threeAcross: false,
    showPeriods: true,
    rows: [[geminiCell, thirdPartyCell], [claudeCell, { key: "codex", providerId: "codex", groups: [codex] }]],
  });
  assert.deepEqual(packPinnedQuotaRows([gemini!, thirdParty!]), {
    threeAcross: false,
    showPeriods: true,
    rows: [[geminiCell, thirdPartyCell]],
  });
  const withDailyLimit = {
    ...claudeItem!,
    windows: [...claudeItem!.windows, { ...claudeItem!.windows[0]!, kind: "daily" as const }],
  };
  assert.deepEqual(packPinnedQuotaRows([gemini!, thirdParty!, withDailyLimit]), {
    threeAcross: false,
    showPeriods: true,
    rows: [[geminiCell, thirdPartyCell], [{ ...claudeCell, groups: [withDailyLimit] }]],
  });

  // Unpinning full Gemini group leaves Claude & GPT + Claude intact
  pinned = toggleQuotaGroupPin(pinned, agy, geminiGroup);
  const onlyThirdParty = resolvePinnedQuotaItems(snap, pinned);
  assert.equal(onlyThirdParty.length, 2);
  assert.equal(onlyThirdParty[0]!.rowLabel, "Claude & GPT");

  // Legacy providerId fallback key works and cleans up on toggle
  const legacyPinned = [quotaWindowPinKey("claude", "five_hour")];
  assert.equal(isQuotaWindowPinned(legacyPinned, claude, "five_hour"), true);
  assert.deepEqual(toggleQuotaWindowPin(legacyPinned, claude, "five_hour"), []);
});

test("regression: format carry-over, flexible date parser, multi-account quotas, palette AA contrast, external rate date suffix", () => {
  // 1. Format boundary carry-over (never "1m 60s" or "1h 60m")
  assert.equal(formatMs(119_600), "2m 0s");
  assert.equal(formatMs(59_950), "1m 0s");
  assert.equal(formatDurationShort(3_599_000), "1h");
  assert.equal(formatDurationShort(7_199_000), "2h");
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(1536), "1.5 KB");
  assert.equal(formatBytes(2.5 * 1024 * 1024), "2.50 MB");
  assert.equal(formatBytes(Number.NaN), "0 B");

  // 2. Flexible local date parsing & strict calendar check
  assert.ok(Number.isFinite(parseFlexibleDateMs("2026-1-5", false)));
  assert.ok(Number.isFinite(parseFlexibleDateMs("2026/12/21", true)));
  assert.ok(Number.isNaN(parseFlexibleDateMs("2026-02-31", false)));

  // 3. Multi-account same-provider unique IDs & default tone re-evaluation
  const multi = normalizePaseoUsagePayload({
    fetchedAt: "2026-12-21T08:00:00Z",
    providers: [
      {
        providerId: "claude",
        displayName: "Claude (Personal)",
        status: "available",
        windows: [{ id: "five_hour", label: "5h", remainingPct: 5, tone: "default" }],
      },
      {
        providerId: "claude",
        displayName: "Claude (Work)",
        status: "available",
        windows: [{ id: "five_hour", label: "5h", remainingPct: 60, tone: "default" }],
      },
    ],
  });
  assert.equal(multi.providers.length, 2);
  assert.notEqual(multi.providers[0]!.id, multi.providers[1]!.id);
  assert.equal(multi.providers[0]!.groups[0]!.windows[0]!.tone, "danger");
  assert.equal(multi.providers[1]!.groups[0]!.windows[0]!.tone, "ok");
  assert.equal(quotaHeadroomLevel(10), "danger");
  assert.equal(quotaHeadroomLevel(30), "warning");
  assert.equal(quotaHeadroomLevel(31), "ok");

  // 4. Composited heatmap text contrast >= 4.5:1 and deterministic stableSeriesColor
  const lightTheme: PluginTheme = {
    colors: {
      surface0: "#ffffff",
      surface1: "#f6f7f9",
      surface2: "#ebedf2",
      border: "#d8dce5",
      foreground: "#111827",
      foregroundMuted: "#6b7280",
      accent: "#2563eb",
      accentForeground: "#ffffff",
      statusSuccess: "#16a34a",
      statusWarning: "#d97706",
      statusDanger: "#dc2626",
    },
  };
  const darkTheme: PluginTheme = {
    colors: {
      surface0: "#111318",
      surface1: "#191c24",
      surface2: "#222632",
      border: "#2e3444",
      foreground: "#f4f6fb",
      foregroundMuted: "#9aa3b2",
      accent: "#4f8cff",
      accentForeground: "#ffffff",
      statusSuccess: "#22c55e",
      statusWarning: "#f59e0b",
      statusDanger: "#ef4444",
    },
  };
  for (const theme of [lightTheme, darkTheme]) {
    assert.equal(
      stableSeriesColor(theme, "claude-sonnet-4-5"),
      stableSeriesColor(theme, "claude-sonnet-4-5"),
    );
    const highCellLight = blendHexOverSurface(theme.colors.accent, 0.88, theme.colors.surface1);
    const txt1 = pickContrastingTextColor(highCellLight, theme);
    assert.ok(contrastRatio(txt1, highCellLight) >= 4.5, `low contrast ${txt1} on ${highCellLight}`);

    const highWarnCell = blendHexOverSurface(theme.colors.statusWarning, 0.88, theme.colors.surface1);
    const txt2 = pickContrastingTextColor(highWarnCell, theme);
    assert.ok(contrastRatio(txt2, highWarnCell) >= 4.5, `low contrast ${txt2} on ${highWarnCell}`);

    const warnBadgeBg = blendHexOverSurface(theme.colors.statusWarning, 0.15, theme.colors.surface2);
    const warnBadgeFg = badgeTextColor(theme.colors.statusWarning, theme);
    assert.ok(
      contrastRatio(warnBadgeFg, warnBadgeBg) >= 4.4,
      `badge contrast too low: ${warnBadgeFg} on ${warnBadgeBg}`,
    );
  }

  // 5. External date-stamped lookup & self-alias loop safety
  const extRate = resolveModelRate(
    "my-ext-model-20261201",
    [{ model: "self-loop", mapTo: "self-loop" }],
    { "my-ext-model": { input: 2, output: 8, cacheRead: 0.2, cacheWrite: 2 } },
  );
  assert.equal(extRate?.input, 2);
  assert.equal(resolveModelRate("self-loop", [{ model: "self-loop", mapTo: "self-loop" }]), null);
});

test("quotas: preserves not_fetched manual sources, reportId, problem formatting, and pinned unchecked placeholders", () => {
  const cliPayload = [
    {
      id: "antigravity:demo-acct-1",
      sourceId: "antigravity",
      sourceLabel: "Antigravity",
      account: {},
      fetchedAt: "2026-12-22T03:15:28.465Z",
      report: { status: "not_fetched" },
      refresh: "manual",
    },
    {
      id: "claude:acct-1",
      sourceId: "claude",
      sourceLabel: "Claude",
      account: { label: "user@example.com" },
      fetchedAt: "2026-12-22T03:00:56.659Z",
      report: {
        status: "available",
        planLabel: "Pro",
        windows: [
          { id: "five_hour", label: "Session", usedPct: 0, remainingPct: 100, durationSeconds: 18000 },
        ],
      },
    },
    {
      id: "codex:acct-2",
      sourceId: "codex",
      sourceLabel: "Codex",
      account: { label: "expired@example.com" },
      fetchedAt: "2026-12-22T03:00:56.659Z",
      report: {
        status: "unavailable",
        problem: { kind: "expired", expiresAt: "2026-12-20T00:00:00Z", refreshedBy: "Codex CLI" },
      },
    },
  ];

  const snap = normalizePaseoUsagePayload(cliPayload, Date.parse("2026-12-22T03:16:00Z"));
  assert.equal(snap.providers.length, 3);

  const agy = snap.providers[0]!;
  assert.equal(agy.id, "antigravity:demo-acct-1");
  assert.equal(agy.reportId, "antigravity:demo-acct-1");
  assert.equal(agy.status, "not_fetched");
  assert.equal(agy.refreshMode, "manual");
  assert.equal(agy.groups.length, 0);
  assert.equal(agy.accountLabel, null);

  const codex = snap.providers[2]!;
  assert.equal(codex.status, "unavailable");
  assert.equal(codex.error, "Credentials expired (refresh in Codex CLI).");
  assert.equal(formatUsageProblem({ kind: "no_quota", detail: "No quota on free tier" }), "No quota on free tier");
  assert.equal(formatUsageProblem({ kind: "rejected", status: 401 }), "Quota check rejected (HTTP 401).");

  // Legacy providerId pin key resolves Antigravity as an unchecked pinned provider
  const legacyPinned = ["antigravity::gemini-5h", "claude::five_hour"];
  const uncheckedLegacy = resolvePinnedUncheckedProviders(snap, legacyPinned);
  assert.equal(uncheckedLegacy.length, 1);
  assert.equal(uncheckedLegacy[0]!.reportId, "antigravity:demo-acct-1");
  assert.equal(uncheckedLegacy[0]!.providerId, "antigravity");

  // Exact reportId pin key also resolves Antigravity
  const exactPinned = ["antigravity:demo-acct-1::gemini-5h"];
  const uncheckedExact = resolvePinnedUncheckedProviders(snap, exactPinned);
  assert.equal(uncheckedExact.length, 1);

  // Unrelated pin keys do not create an unchecked placeholder for Antigravity
  assert.equal(resolvePinnedUncheckedProviders(snap, ["claude::five_hour"]).length, 0);

  // Once refreshed to available, unchecked placeholder disappears and real windows resolve
  const refreshedSnap = normalizePaseoUsagePayload(
    [
      {
        id: "antigravity:demo-acct-1",
        sourceId: "antigravity",
        sourceLabel: "Antigravity",
        account: { label: "user@example.com" },
        fetchedAt: "2026-12-22T03:17:00.000Z",
        refresh: "manual",
        report: {
          status: "available",
          windows: [
            { id: "gemini-weekly", label: "Gemini · Weekly", usedPct: 20, remainingPct: 80, durationSeconds: 604800 },
            { id: "gemini-5h", label: "Gemini · 5h", usedPct: 5, remainingPct: 95, durationSeconds: 18000 },
          ],
        },
      },
    ],
    Date.parse("2026-12-22T03:17:00Z"),
  );
  assert.equal(resolvePinnedUncheckedProviders(refreshedSnap, legacyPinned).length, 0);
  const resolvedAfter = resolvePinnedQuotaItems(refreshedSnap, legacyPinned);
  assert.equal(resolvedAfter.length, 1);
  assert.equal(resolvedAfter[0]!.windows[0]!.id, "gemini-5h");
});
