import { PROVIDER_LABELS } from "./contracts";

export type Locale = "zh" | "en";

export function formatTokens(n: number): string {
  if (!Number.isFinite(n)) return "0";
  const abs = Math.abs(n);
  if (abs >= 999_500_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 999_500) return `${(n / 1_000_000).toFixed(abs >= 10_000_000 ? 1 : 2)}M`;
  if (abs >= 1_000) return `${(n / 1_000).toFixed(abs >= 100_000 ? 0 : 1)}K`;
  return `${Math.round(n)}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb < 10 ? mb.toFixed(2) : mb.toFixed(1)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

export function formatUsd(n: number, unpriced = false): string {
  if (!Number.isFinite(n)) return "$0.00";
  const abs = Math.abs(n);
  let body: string;
  if (abs === 0) body = "$0.00";
  else if (abs < 0.01) body = `$${n.toFixed(4)}`;
  else if (abs < 100) body = `$${n.toFixed(2)}`;
  else body = `$${Math.round(n).toLocaleString("en-US")}`;
  return unpriced ? `${body}+` : body;
}

export function formatPct(ratio: number, digits = 1): string {
  if (!Number.isFinite(ratio)) return "0%";
  return `${(ratio * 100).toFixed(digits)}%`;
}

export function formatMs(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return "—";
  if (ms < 0) return "0ms";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 59_950) return `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)}s`;
  const totalSec = Math.round(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}m ${s}s`;
}

export function formatTps(tps: number | null | undefined): string {
  if (tps == null || !Number.isFinite(tps)) return "—";
  if (tps >= 100) return `${Math.round(tps)} tok/s`;
  return `${tps.toFixed(1)} tok/s`;
}

export function formatDurationShort(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "<1s";
  if (ms < 59_500) return `${Math.max(1, Math.round(ms / 1000))}s`;
  const totalMin = Math.round(ms / 60_000);
  if (totalMin < 60) return `${totalMin}m`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

export function formatDateShort(ts: number): string {
  if (!Number.isFinite(ts)) return "—";
  const d = new Date(ts);
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${m}-${day}`;
}

export function formatDateIso(ts: number): string {
  if (!Number.isFinite(ts)) return "—";
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function formatDateTimeShort(ts: number): string {
  if (!Number.isFinite(ts)) return "—";
  const d = new Date(ts);
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${m}-${day} ${hh}:${mm}`;
}

/**
 * Parses flexible local date strings such as "2026-12-01", "2026-1-5", or "2026/12/1"
 * with strict calendar validation (rejecting e.g. 2026-02-31).
 */
export function parseFlexibleDateMs(raw: string, endOfDay = false): number {
  const m = /^\s*(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\s*$/.exec(raw);
  if (!m) return Number.NaN;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return Number.NaN;
  const dt = endOfDay
    ? new Date(year, month - 1, day, 23, 59, 59, 999)
    : new Date(year, month - 1, day, 0, 0, 0, 0);
  if (dt.getFullYear() !== year || dt.getMonth() !== month - 1 || dt.getDate() !== day) {
    return Number.NaN;
  }
  return dt.getTime();
}

export function t(locale: Locale, zh: string, en: string): string {
  return locale === "zh" ? zh : en;
}

export function shortModelName(model: string): string {
  const slash = model.lastIndexOf("/");
  const base = slash >= 0 ? model.slice(slash + 1) : model;
  return base.length > 34 ? `${base.slice(0, 31)}…` : base;
}

export function formatProviderLabel(provider: string): string {
  return PROVIDER_LABELS[provider] ?? provider;
}

export function formatPhaseLabel(
  phase: "waiting_first_token" | "thinking" | "responding" | "running_tool",
  locale: Locale,
): string {
  switch (phase) {
    case "waiting_first_token":
      return t(locale, "等待首字", "Waiting TTFT");
    case "thinking":
      return t(locale, "思考中", "Thinking");
    case "responding":
      return t(locale, "输出中", "Responding");
    case "running_tool":
      return t(locale, "调用工具", "Running tool");
  }
}

export function formatGranularityLabel(
  granularity: "minute" | "hour" | "day" | "week" | "month",
  locale: Locale,
): string {
  switch (granularity) {
    case "minute":
      return t(locale, "按分钟", "Minute");
    case "hour":
      return t(locale, "按小时", "Hour");
    case "day":
      return t(locale, "按天", "Day");
    case "week":
      return t(locale, "按周", "Week");
    case "month":
      return t(locale, "按月", "Month");
  }
}

export function formatFidelityLabel(
  fidelity: "exact" | "estimated" | "none",
  locale: Locale,
): string {
  switch (fidelity) {
    case "exact":
      return t(locale, "实时精确", "Exact");
    case "estimated":
      return t(locale, "推算", "Est");
    case "none":
    default:
      return t(locale, "无", "None");
  }
}

export function formatQuotaStatusLabel(
  status: "available" | "not_fetched" | "unavailable" | "error",
  locale: Locale,
): string {
  switch (status) {
    case "available":
      return t(locale, "正常", "Available");
    case "not_fetched":
      return t(locale, "未检查", "Not checked");
    case "unavailable":
      return t(locale, "未登录/不可用", "Unavailable");
    case "error":
      return t(locale, "读取失败", "Error");
  }
}
