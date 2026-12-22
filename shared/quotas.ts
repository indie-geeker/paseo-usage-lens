import type {
  QuotaBalance,
  QuotaDetail,
  QuotaDisplayMode,
  QuotaGroup,
  QuotaProviderCard,
  QuotaSnapshot,
  QuotaWindow,
  QuotaWindowKind,
} from "./contracts";

const KIND_ORDER: Record<QuotaWindowKind, number> = {
  "5h": 1,
  daily: 2,
  weekly: 3,
  monthly: 4,
  other: 5,
};

export function classifyWindowKind(
  id: string,
  label: string,
  shortLabel?: string,
  durationSeconds?: number | null,
): QuotaWindowKind {
  if (typeof durationSeconds === "number" && Number.isFinite(durationSeconds) && durationSeconds > 0) {
    if (durationSeconds <= 21_600) return "5h";
    if (durationSeconds <= 93_600) return "daily";
    if (durationSeconds <= 691_200) return "weekly";
    if (durationSeconds <= 2_764_800) return "monthly";
  }
  const hay = `${id} ${label} ${shortLabel ?? ""}`.toLowerCase();
  if (/(?:5\s*h|five[_ -]?hour|session|\b5hr\b)/.test(hay)) return "5h";
  if (/(?:24\s*h|daily|\b1d\b|day\b)/.test(hay)) return "daily";
  if (/(?:week|weekly|7\s*d|\bwk\b)/.test(hay)) return "weekly";
  if (/(?:month|monthly|30\s*d)/.test(hay)) return "monthly";
  return "other";
}

/**
 * Splits compound window labels such as "Gemini · Weekly" or "Claude and GPT · 5h"
 * into `{ group: "Gemini", windowLabel: "Weekly" }` so multi-pool providers
 * (like Antigravity) render each model pool cleanly with 5h before Weekly.
 */
export function splitWindowGroup(label: string): { group: string | null; windowLabel: string } {
  const sepIdx = label.indexOf("·");
  if (sepIdx > 0) {
    const group = label.slice(0, sepIdx).trim();
    const rest = label.slice(sepIdx + 1).trim();
    if (group && rest) return { group, windowLabel: rest };
  }
  return { group: null, windowLabel: label.trim() };
}

function clampPct(v: number): number {
  return Math.round(Math.min(100, Math.max(0, v)) * 10) / 10;
}

function computePacePct(
  resetsAt: string | null,
  durationSeconds: number | null,
  nowMs: number,
): number | null {
  if (!resetsAt || !durationSeconds || durationSeconds <= 0) return null;
  const resetMs = Date.parse(resetsAt);
  if (!Number.isFinite(resetMs)) return null;
  const durationMs = durationSeconds * 1000;
  const startMs = resetMs - durationMs;
  const elapsed = nowMs - startMs;
  if (elapsed < 0 || elapsed > durationMs) return null;
  return clampPct((elapsed / durationMs) * 100);
}

export const QUOTA_DANGER_PCT = 10;
export const QUOTA_WARNING_PCT = 30;

export function quotaHeadroomLevel(
  remainingPct: number | null | undefined,
  tone?: "default" | "ok" | "warning" | "danger",
): "danger" | "warning" | "ok" | "default" {
  if (remainingPct != null && Number.isFinite(remainingPct)) {
    if (remainingPct <= QUOTA_DANGER_PCT) return "danger";
    if (remainingPct <= QUOTA_WARNING_PCT) return "warning";
    return "ok";
  }
  if (tone === "danger" || tone === "warning" || tone === "ok") return tone;
  return "default";
}

export function normalizePoolLabel(label: string): string {
  return label.replace(/\band\b/gi, "&").replace(/\s+/g, " ").trim();
}

function normalizeTone(
  rawTone: unknown,
  remainingPct: number | null,
): "default" | "ok" | "warning" | "danger" {
  if (rawTone === "ok" || rawTone === "warning" || rawTone === "danger" || rawTone === "default") {
    // Re-evaluate strictly by remaining headroom if raw tone was only "default" or "ok"
    if (remainingPct != null && (rawTone === "ok" || rawTone === "default")) {
      if (remainingPct <= QUOTA_DANGER_PCT) return "danger";
      if (remainingPct <= QUOTA_WARNING_PCT) return "warning";
      if (rawTone === "default") return "ok";
    }
    return rawTone;
  }
  return quotaHeadroomLevel(remainingPct);
}

export function sortQuotaWindows(windows: readonly QuotaWindow[]): QuotaWindow[] {
  return [...windows].sort((a, b) => {
    const rankDiff = KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
    if (rankDiff !== 0) return rankDiff;
    const durA = a.durationSeconds ?? Number.POSITIVE_INFINITY;
    const durB = b.durationSeconds ?? Number.POSITIVE_INFINITY;
    if (durA !== durB) return durA - durB;
    return a.label.localeCompare(b.label);
  });
}

function parseWindow(raw: Record<string, unknown>, nowMs: number): QuotaWindow {
  const id = String(raw.id ?? "window");
  const fullLabel = String(raw.label ?? raw.name ?? id);
  const shortLabel = typeof raw.shortLabel === "string" ? raw.shortLabel : null;
  const durationSeconds =
    typeof raw.durationSeconds === "number" && Number.isFinite(raw.durationSeconds)
      ? raw.durationSeconds
      : typeof raw.windowSeconds === "number" && Number.isFinite(raw.windowSeconds)
        ? raw.windowSeconds
        : null;

  let usedPct: number | null =
    typeof raw.usedPct === "number" && Number.isFinite(raw.usedPct)
      ? clampPct(raw.usedPct)
      : typeof raw.usedPercent === "number" && Number.isFinite(raw.usedPercent)
        ? clampPct(raw.usedPercent)
        : typeof raw.utilization === "number" && Number.isFinite(raw.utilization)
          ? clampPct(raw.utilization <= 1 ? raw.utilization * 100 : raw.utilization)
          : null;

  let remainingPct: number | null =
    typeof raw.remainingPct === "number" && Number.isFinite(raw.remainingPct)
      ? clampPct(raw.remainingPct)
      : null;

  if (usedPct != null && remainingPct == null) {
    remainingPct = clampPct(100 - usedPct);
  } else if (remainingPct != null && usedPct == null) {
    usedPct = clampPct(100 - remainingPct);
  }

  const resetsAt =
    typeof raw.resetsAt === "string" && raw.resetsAt
      ? raw.resetsAt
      : typeof raw.resetAt === "string" && raw.resetAt
        ? raw.resetAt
        : null;

  const runsOutAt = typeof raw.runsOutAt === "string" && raw.runsOutAt ? raw.runsOutAt : null;
  const shortfallPct =
    typeof raw.shortfallPct === "number" && Number.isFinite(raw.shortfallPct)
      ? clampPct(raw.shortfallPct)
      : null;

  const kind = classifyWindowKind(id, fullLabel, shortLabel ?? undefined, durationSeconds);
  const { group, windowLabel } = splitWindowGroup(fullLabel);
  const paceUsedPct = computePacePct(resetsAt, durationSeconds, nowMs);
  const paceRemainingPct = paceUsedPct != null ? clampPct(100 - paceUsedPct) : null;

  return {
    id,
    kind,
    groupLabel: group,
    label: windowLabel,
    fullLabel,
    shortLabel,
    usedPct,
    remainingPct,
    paceUsedPct,
    paceRemainingPct,
    resetsAt,
    durationSeconds,
    runsOutAt,
    shortfallPct,
    tone: normalizeTone(raw.tone, remainingPct),
  };
}

function parseBalance(raw: Record<string, unknown>): QuotaBalance {
  const unitRaw = raw.unit;
  const unit: QuotaBalance["unit"] =
    unitRaw === "tokens" || unitRaw === "usd" || unitRaw === "credits" || unitRaw === "requests"
      ? unitRaw
      : "credits";
  const toneRaw = raw.tone;
  const tone: QuotaBalance["tone"] =
    toneRaw === "ok" || toneRaw === "warning" || toneRaw === "danger" || toneRaw === "default"
      ? toneRaw
      : "default";
  return {
    id: String(raw.id ?? "balance"),
    label: String(raw.label ?? raw.id ?? "Balance"),
    used: typeof raw.used === "number" && Number.isFinite(raw.used) ? raw.used : null,
    remaining:
      typeof raw.remaining === "number" && Number.isFinite(raw.remaining) ? raw.remaining : null,
    limit: typeof raw.limit === "number" && Number.isFinite(raw.limit) ? raw.limit : null,
    unit,
    resetsAt: typeof raw.resetsAt === "string" ? raw.resetsAt : null,
    tone,
  };
}

function parseDetail(raw: Record<string, unknown>): QuotaDetail {
  const toneRaw = raw.tone;
  const tone: QuotaDetail["tone"] =
    toneRaw === "ok" || toneRaw === "warning" || toneRaw === "danger" || toneRaw === "default"
      ? toneRaw
      : "default";
  return {
    id: String(raw.id ?? "detail"),
    label: String(raw.label ?? ""),
    value: String(raw.value ?? ""),
    tone,
  };
}

export function formatUsageProblem(problem: unknown): string | null {
  if (!problem || typeof problem !== "object") return null;
  const p = problem as Record<string, unknown>;
  if (typeof p.detail === "string" && p.detail.trim()) return p.detail.trim();
  if (typeof p.message === "string" && p.message.trim()) return p.message.trim();
  const refreshedBy = typeof p.refreshedBy === "string" && p.refreshedBy.trim() ? p.refreshedBy.trim() : null;
  if (p.kind === "expired") {
    return refreshedBy
      ? `Credentials expired (refresh in ${refreshedBy}).`
      : "Credentials expired.";
  }
  if (p.kind === "rejected") {
    const status = typeof p.status === "number" ? `HTTP ${p.status}` : "request rejected";
    return refreshedBy
      ? `Quota check rejected (${status}; refresh in ${refreshedBy}).`
      : `Quota check rejected (${status}).`;
  }
  if (p.kind === "no_quota") {
    return "No quota information available.";
  }
  return null;
}

/**
 * Normalizes raw Paseo `providers.listUsage()` or `paseo usage ls --json` payloads into
 * unified, consistently sorted QuotaProviderCards where EVERY provider & model pool
 * always puts 5-hour / shortest windows BEFORE daily/weekly/monthly windows.
 */
export function normalizePaseoUsagePayload(raw: unknown, nowMs = Date.now()): QuotaSnapshot {
  const fetchedAt =
    raw && typeof raw === "object" && typeof (raw as Record<string, unknown>).fetchedAt === "string"
      ? String((raw as Record<string, unknown>).fetchedAt)
      : new Date(nowMs).toISOString();

  let rawEntries: Record<string, unknown>[] = [];
  if (Array.isArray(raw)) {
    rawEntries = raw.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"));
  } else if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    const list = Array.isArray(obj.providers)
      ? obj.providers
      : Array.isArray(obj.entries)
        ? obj.entries
        : [];
    rawEntries = list.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"));
  }

  const providers: QuotaProviderCard[] = [];
  const providerCounts = new Map<string, number>();
  for (const entry of rawEntries) {
    const pid = String(entry.providerId ?? entry.sourceId ?? entry.provider ?? entry.id ?? "unknown");
    providerCounts.set(pid, (providerCounts.get(pid) ?? 0) + 1);
  }
  const seenIds = new Set<string>();

  for (let entryIdx = 0; entryIdx < rawEntries.length; entryIdx += 1) {
    const entry = rawEntries[entryIdx]!;
    // Support BOTH SDK shape (flat ProviderUsage) and CLI shape (nested entry.report)
    const report =
      entry.report && typeof entry.report === "object"
        ? (entry.report as Record<string, unknown>)
        : entry;

    const providerId = String(
      entry.providerId ?? entry.sourceId ?? entry.provider ?? entry.id ?? "unknown",
    );
    const displayName = String(
      entry.displayName ?? entry.sourceLabel ?? entry.name ?? providerId,
    );
    const accountObj =
      entry.account && typeof entry.account === "object"
        ? (entry.account as Record<string, unknown>)
        : null;
    const accountLabel =
      (typeof accountObj?.label === "string" && accountObj.label) ||
      (typeof entry.sourceLabel === "string" && entry.sourceLabel !== displayName
        ? entry.sourceLabel
        : null);

    const hasExplicitId = typeof entry.id === "string" && entry.id.trim().length > 0;
    const reportId = hasExplicitId ? String(entry.id).trim() : null;
    const isMultiAccount = (providerCounts.get(providerId) ?? 0) > 1;
    let cardId = reportId
      ? reportId
      : isMultiAccount
        ? `${providerId}:${accountLabel || displayName || entryIdx}`
        : providerId;
    if (seenIds.has(cardId)) {
      cardId = `${cardId}#${entryIdx}`;
    }
    seenIds.add(cardId);

    const statusRaw = report.status ?? entry.status;
    const status: QuotaProviderCard["status"] =
      statusRaw === "available" ||
      statusRaw === "not_fetched" ||
      statusRaw === "unavailable" ||
      statusRaw === "error"
        ? statusRaw
        : "available";

    const refreshMode: QuotaProviderCard["refreshMode"] =
      entry.refresh === "manual" ? "manual" : "automatic";

    const planLabel = typeof report.planLabel === "string" && report.planLabel ? report.planLabel : null;
    const error =
      (typeof report.error === "string" && report.error) ||
      formatUsageProblem(report.problem) ||
      null;

    const rawWindows = Array.isArray(report.windows)
      ? (report.windows as Record<string, unknown>[])
      : [];
    const parsedWindows = rawWindows
      .filter((w) => w && typeof w === "object")
      .map((w) => parseWindow(w, nowMs));

    // Group windows by sub-pool (e.g., Antigravity "Gemini" vs "Claude and GPT") while
    // preserving the order in which distinct pools appear, and strictly sorting windows
    // inside EACH pool: 5h -> daily -> weekly -> monthly -> other!
    const groupOrder: string[] = [];
    const groupMap = new Map<string, QuotaWindow[]>();
    for (const win of parsedWindows) {
      const gKey = win.groupLabel ?? "__default__";
      if (!groupMap.has(gKey)) {
        groupOrder.push(gKey);
        groupMap.set(gKey, []);
      }
      groupMap.get(gKey)!.push(win);
    }

    const baseTitle =
      isMultiAccount && accountLabel && !displayName.includes(accountLabel)
        ? `${displayName} (${accountLabel})`
        : displayName;

    const groups: QuotaGroup[] = groupOrder.map((gKey) => {
      const sorted = sortQuotaWindows(groupMap.get(gKey) ?? []);
      const groupName = gKey === "__default__" ? null : gKey;
      const win5h = sorted.find((w) => w.kind === "5h") ?? null;
      const winWeekly = sorted.find((w) => w.kind === "weekly") ?? null;
      return {
        id: `${providerId}:${gKey}`,
        groupLabel: groupName,
        displayTitle: groupName ? `${baseTitle} · ${groupName}` : baseTitle,
        windows: sorted,
        window5h: win5h,
        windowWeekly: winWeekly,
      };
    });

    const rawBalances = Array.isArray(report.balances)
      ? (report.balances as Record<string, unknown>[])
      : [];
    const balances = rawBalances.filter((b) => b && typeof b === "object").map(parseBalance);

    const rawDetails = Array.isArray(report.details)
      ? (report.details as Record<string, unknown>[])
      : [];
    const details = rawDetails.filter((d) => d && typeof d === "object").map(parseDetail);

    providers.push({
      id: cardId,
      reportId,
      providerId,
      displayName,
      planLabel,
      accountLabel,
      status,
      refreshMode,
      fetchedAt:
        typeof entry.fetchedAt === "string"
          ? entry.fetchedAt
          : typeof report.fetchedAt === "string"
            ? report.fetchedAt
            : fetchedAt,
      error,
      groups,
      balances,
      details,
    });
  }

  return {
    fetchedAt,
    providers,
  };
}

export function formatResetCountdown(
  resetsAt: string | null | undefined,
  locale: "zh" | "en",
  nowMs = Date.now(),
): string {
  if (!resetsAt) return locale === "zh" ? "未开始计时" : "Not started";
  const target = Date.parse(resetsAt);
  if (!Number.isFinite(target)) return "—";
  const diff = target - nowMs;
  if (diff <= 0) return locale === "zh" ? "即将重置" : "Resetting now";
  const mins = Math.floor(diff / 60_000);
  const hours = Math.floor(mins / 60);
  const days = Math.floor(hours / 24);
  if (days > 0) {
    const remH = hours % 24;
    return locale === "zh" ? `${days}天 ${remH}小时后重置` : `Resets in ${days}d ${remH}h`;
  }
  if (hours > 0) {
    const remM = mins % 60;
    return locale === "zh" ? `${hours}小时 ${remM}分后重置` : `Resets in ${hours}h ${remM}m`;
  }
  return locale === "zh" ? `${Math.max(1, mins)}分钟后重置` : `Resets in ${Math.max(1, mins)}m`;
}

export interface PinnedQuotaGroupItem {
  key: string;
  providerId: string;
  groupLabel: string | null;
  displayTitle: string;
  rowLabel: string;
  windows: QuotaWindow[];
}

interface PinnedQuotaProviderCell {
  key: string;
  providerId: string;
  sharedPool?: boolean;
  groups: PinnedQuotaGroupItem[];
}

export function packPinnedQuotaRows(items: readonly PinnedQuotaGroupItem[]): {
  threeAcross: boolean;
  showPeriods: boolean;
  rows: PinnedQuotaProviderCell[][];
} {
  const threeAcross = items.length === 3 && items.every(({ windows }) =>
    windows.length <= 2 &&
    windows.every(({ kind }) => kind === "5h" || kind === "weekly") &&
    (windows.length < 2 || windows[0]?.kind !== windows[1]?.kind),
  );
  const columns = threeAcross ? 3 : 2;
  const rows: PinnedQuotaProviderCell[][] = [];
  for (let i = 0; i < items.length; i += columns) {
    const row: PinnedQuotaProviderCell[] = [];
    for (const group of items.slice(i, i + columns)) {
      const previous = row.at(-1);
      if (threeAcross && previous?.providerId === group.providerId) {
        previous.groups.push(group);
      } else {
        const cell = { key: group.key, providerId: group.providerId, groups: [group] };
        const label = group.groupLabel ?? "";
        const sharedPool = !threeAcross && group.providerId === "antigravity" &&
          /\bclaude\b/i.test(label) && /\bgpt\b/i.test(label);
        row.push(sharedPool ? { ...cell, sharedPool } : cell);
      }
    }
    rows.push(row);
  }
  return { threeAcross, showPeriods: !threeAcross && items.length >= 2, rows };
}

export function quotaWindowPinKey(providerEntryId: string, windowId: string): string {
  return `${providerEntryId}::${windowId}`;
}

function legacyProviderPinKey(providerId: string, windowId: string): string {
  return `${providerId}::${windowId}`;
}

export function isQuotaWindowPinned(
  pinnedKeys: readonly string[],
  provider: Pick<QuotaProviderCard, "id" | "providerId">,
  windowId: string,
): boolean {
  if (pinnedKeys.length === 0) return false;
  const exact = quotaWindowPinKey(provider.id, windowId);
  if (pinnedKeys.includes(exact)) return true;
  if (provider.providerId !== provider.id) {
    const fallback = legacyProviderPinKey(provider.providerId, windowId);
    if (pinnedKeys.includes(fallback)) return true;
  }
  return false;
}

export function toggleQuotaWindowPin(
  pinnedKeys: readonly string[],
  provider: Pick<QuotaProviderCard, "id" | "providerId">,
  windowId: string,
): string[] {
  const exact = quotaWindowPinKey(provider.id, windowId);
  const fallback =
    provider.providerId !== provider.id ? legacyProviderPinKey(provider.providerId, windowId) : null;
  const pinned = isQuotaWindowPinned(pinnedKeys, provider, windowId);
  if (pinned) {
    return pinnedKeys.filter((k) => k !== exact && (fallback == null || k !== fallback));
  }
  return [...pinnedKeys, exact];
}

export function toggleQuotaGroupPin(
  pinnedKeys: readonly string[],
  provider: Pick<QuotaProviderCard, "id" | "providerId">,
  group: Pick<QuotaGroup, "windows">,
): string[] {
  if (group.windows.length === 0) return [...pinnedKeys];
  const allPinned = group.windows.every((w) => isQuotaWindowPinned(pinnedKeys, provider, w.id));
  if (allPinned) {
    const removeSet = new Set<string>();
    for (const w of group.windows) {
      removeSet.add(quotaWindowPinKey(provider.id, w.id));
      if (provider.providerId !== provider.id) {
        removeSet.add(legacyProviderPinKey(provider.providerId, w.id));
      }
    }
    return pinnedKeys.filter((k) => !removeSet.has(k));
  }
  const next = [...pinnedKeys];
  for (const w of group.windows) {
    if (!isQuotaWindowPinned(next, provider, w.id)) {
      next.push(quotaWindowPinKey(provider.id, w.id));
    }
  }
  return next;
}

export function shortQuotaWindowTag(
  win: Pick<QuotaWindow, "kind" | "shortLabel" | "label">,
): string {
  if (win.kind === "5h") return "5h";
  if (win.kind === "daily") return "1d";
  if (win.kind === "weekly") return "wk";
  if (win.kind === "monthly") return "mo";
  const raw = (win.shortLabel || win.label).trim();
  return raw.length <= 5 ? raw : `${raw.slice(0, 4)}…`;
}

export function formatCompactQuotaPct(
  win: Pick<QuotaWindow, "remainingPct" | "usedPct">,
  mode: QuotaDisplayMode,
): string {
  const val = mode === "remaining" ? win.remainingPct : win.usedPct;
  if (val == null || !Number.isFinite(val)) return "—";
  return `${Math.round(val)}%`;
}

export interface PinnedUncheckedProvider {
  key: string;
  id: string;
  reportId: string | null;
  providerId: string;
  displayName: string;
  accountLabel: string | null;
}

export function resolvePinnedUncheckedProviders(
  snapshot: QuotaSnapshot,
  pinnedKeys: readonly string[],
): PinnedUncheckedProvider[] {
  if (pinnedKeys.length === 0 || snapshot.providers.length === 0) return [];

  const resolvedProviderIds = new Set<string>();
  const providerCounts = new Map<string, number>();
  for (const provider of snapshot.providers) {
    providerCounts.set(provider.providerId, (providerCounts.get(provider.providerId) ?? 0) + 1);
    for (const group of provider.groups) {
      if (group.windows.some((w) => isQuotaWindowPinned(pinnedKeys, provider, w.id))) {
        resolvedProviderIds.add(provider.providerId);
        break;
      }
    }
  }

  const result: PinnedUncheckedProvider[] = [];
  for (const provider of snapshot.providers) {
    if (provider.status !== "not_fetched") continue;
    const exactPrefix = `${provider.id}::`;
    const reportPrefix = provider.reportId ? `${provider.reportId}::` : null;
    const legacyPrefix = `${provider.providerId}::`;
    const allowLegacy =
      (providerCounts.get(provider.providerId) ?? 0) === 1 ||
      !resolvedProviderIds.has(provider.providerId);

    const hasPin = pinnedKeys.some(
      (k) =>
        k.startsWith(exactPrefix) ||
        (reportPrefix != null && k.startsWith(reportPrefix)) ||
        (allowLegacy && k.startsWith(legacyPrefix)),
    );
    if (!hasPin) continue;

    result.push({
      key: `${provider.id}:not_fetched`,
      id: provider.id,
      reportId: provider.reportId,
      providerId: provider.providerId,
      displayName: provider.displayName,
      accountLabel: provider.accountLabel,
    });
  }

  return result;
}

export function resolvePinnedQuotaItems(
  snapshot: QuotaSnapshot,
  pinnedKeys: readonly string[],
): PinnedQuotaGroupItem[] {
  if (pinnedKeys.length === 0 || snapshot.providers.length === 0) return [];
  const items: PinnedQuotaGroupItem[] = [];

  for (const provider of snapshot.providers) {
    for (const group of provider.groups) {
      const pinnedWindows = group.windows.filter((w) =>
        isQuotaWindowPinned(pinnedKeys, provider, w.id),
      );
      if (pinnedWindows.length === 0) continue;
      items.push({
        key: `${provider.id}:${group.id}`,
        providerId: provider.providerId,
        groupLabel: group.groupLabel,
        displayTitle: group.displayTitle,
        rowLabel: group.groupLabel ? normalizePoolLabel(group.groupLabel) : provider.displayName,
        windows: sortQuotaWindows(pinnedWindows),
      });
    }
  }

  return items;
}
