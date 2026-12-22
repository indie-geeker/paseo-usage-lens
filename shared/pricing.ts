import type { CostSource, CustomModelPrice } from "./contracts";

export interface ModelRate {
  /** USD per 1M fresh (uncached) input tokens */
  input: number;
  /** USD per 1M output tokens (includes reasoning when folded) */
  output: number;
  /** USD per 1M cache read tokens */
  cacheRead: number;
  /** USD per 1M short-TTL (5m) cache write tokens */
  cacheWrite: number;
  /** USD per 1M long-TTL (1h) cache write tokens (Anthropic 1.6x vs 5m) */
  cacheWriteLong?: number;
  /** Optional known context window limit in tokens */
  contextLimit?: number;
}

export interface TokenCostQuery {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cacheWriteLong?: number;
  reportedCost?: number;
}

export interface TokenCostResult {
  reportedCostUsd: number;
  estimatedCostUsd: number;
  costUsd: number;
  cacheSavingsUsd: number;
  unpricedTokens: number;
  source: Exclude<CostSource, "mixed">;
  contextLimit: number | null;
}

const MILLION = 1_000_000;

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

function anthropic(
  input: number,
  output: number,
  contextLimit = 200_000,
  cacheRead = round4(input * 0.1),
  cacheWrite = round4(input * 1.25),
): ModelRate {
  return {
    input,
    output,
    cacheRead,
    cacheWrite,
    cacheWriteLong: round4(input * 2.0),
    contextLimit,
  };
}

function standard(
  input: number,
  output: number,
  contextLimit = 200_000,
  cacheRead = round4(input * 0.1),
  cacheWrite = input,
): ModelRate {
  return { input, output, cacheRead, cacheWrite, contextLimit };
}

export const BUILTIN_RATES: Readonly<Record<string, ModelRate>> = {
  // Anthropic Claude
  "claude-opus-5-5": anthropic(4, 20, 1_000_000, 0.2),
  "claude-opus-5": anthropic(5, 25, 1_000_000),
  "claude-opus-4-8": anthropic(5, 25, 1_000_000),
  "claude-opus-4-7": anthropic(5, 25, 1_000_000),
  "claude-opus-4-6": anthropic(5, 25, 1_000_000),
  "claude-opus-4-5": anthropic(5, 25, 200_000),
  "claude-opus-4-1": anthropic(15, 75, 200_000),
  "claude-opus-4": anthropic(15, 75, 200_000),
  "claude-4-1-opus": anthropic(15, 75, 200_000),
  "claude-4-opus": anthropic(15, 75, 200_000),
  "claude-sonnet-5-5": anthropic(2, 10, 1_000_000, 0.1),
  "claude-sonnet-5": anthropic(2, 10, 1_000_000),
  "claude-sonnet-4-6": anthropic(3, 15, 1_000_000),
  "claude-sonnet-4-5": anthropic(3, 15, 200_000),
  "claude-sonnet-4": anthropic(3, 15, 200_000),
  "claude-4-5-sonnet": anthropic(3, 15, 200_000),
  "claude-4-sonnet": anthropic(3, 15, 200_000),
  "claude-3-7-sonnet": anthropic(3, 15, 200_000),
  "claude-3-5-sonnet": anthropic(3, 15, 200_000),
  "claude-haiku-5-5": anthropic(0.1, 0.5, 200_000),
  "claude-haiku-5": anthropic(0.1, 0.5, 200_000),
  "claude-haiku-4-5": anthropic(1, 5, 200_000),
  "claude-3-5-haiku": anthropic(0.8, 4, 200_000),
  "claude-3-haiku": anthropic(0.25, 1.25, 200_000, 0.03, 0.3),

  // OpenAI / Codex
  "gpt-6-2-astra": standard(8, 40, 400_000),
  "gpt-6-astra": standard(10, 50, 400_000),
  "gpt-6-2-sol": standard(2, 10, 400_000),
  "gpt-6-1-sol": standard(2, 10, 400_000),
  "gpt-6-sol": standard(2, 10, 400_000),
  "gpt-5-5-pro": standard(30, 180, 400_000),
  "gpt-5-5": standard(5, 30, 400_000),
  "gpt-5-4-pro": standard(30, 180, 400_000),
  "gpt-5-4-mini": standard(0.75, 4.5, 400_000),
  "gpt-5-4-nano": standard(0.2, 1.25, 400_000),
  "gpt-5-4": standard(2.5, 15, 400_000),
  "gpt-5-3-codex": standard(1.75, 14, 400_000),
  "gpt-5-2-codex": standard(1.75, 14, 400_000),
  "gpt-5-2-pro": standard(21, 168, 400_000),
  "gpt-5-2": standard(1.75, 14, 400_000),
  "gpt-5-1-codex-mini": standard(0.25, 2, 400_000),
  "gpt-5-1-codex-max": standard(1.25, 10, 400_000),
  "gpt-5-1-codex": standard(1.25, 10, 400_000),
  "gpt-5-1": standard(1.25, 10, 400_000),
  "gpt-5-codex": standard(1.25, 10, 400_000),
  "gpt-5-pro": standard(15, 120, 400_000),
  "gpt-5-mini": standard(0.25, 2, 400_000),
  "gpt-5-nano": standard(0.05, 0.4, 400_000),
  "gpt-5": standard(1.25, 10, 400_000),
  "gpt-4-1-mini": standard(0.4, 1.6, 1_000_000, 0.1),
  "gpt-4-1-nano": standard(0.1, 0.4, 1_000_000, 0.025),
  "gpt-4-1": standard(2, 8, 1_000_000, 0.5),
  "gpt-4o-mini": standard(0.15, 0.6, 128_000, 0.075),
  "gpt-4o": standard(2.5, 10, 128_000, 1.25),
  "o3-pro": standard(20, 80, 200_000, 5),
  "o3-mini": standard(1.1, 4.4, 200_000, 0.275),
  "o3": standard(2, 8, 200_000, 0.5),
  "o4-mini": standard(1.1, 4.4, 200_000, 0.275),

  // Google Gemini / Antigravity
  "gemini-4-carbon": standard(4, 20, 1_000_000),
  "gemini-4-argon": standard(4, 20, 1_000_000),
  "gemini-4-neon": standard(3, 15, 1_000_000),
  "gemini-4-helium": standard(3, 15, 1_000_000),
  "gemini-4-hydrogen": standard(1.5, 7.5, 1_000_000, 0.075),
  "gemini-3-5-flash-lite": standard(0.3, 2.5, 1_000_000),
  "gemini-3-5-flash": standard(1.5, 9, 1_000_000),
  "gemini-3-1-pro": standard(2, 12, 1_000_000),
  "gemini-3-1-flash-lite": standard(0.25, 1.5, 1_000_000),
  "gemini-3-pro": standard(2, 12, 1_000_000),
  "gemini-3-flash": standard(0.5, 3, 1_000_000),
  "gemini-2-5-pro": standard(1.25, 10, 1_000_000),
  "gemini-2-5-flash-lite": standard(0.1, 0.4, 1_000_000),
  "gemini-2-5-flash": standard(0.3, 2.5, 1_000_000),
  "gemini-2-0-flash": standard(0.1, 0.4, 1_000_000, 0.025),

  // DeepSeek / Kimi / Qwen / GLM / MiniMax
  "deepseek-v4-pro": standard(1.32, 3.96, 128_000),
  "deepseek-v4-flash": standard(0.14, 0.28, 128_000),
  "deepseek-r1": standard(0.55, 2.19, 128_000, 0.14),
  "deepseek-reasoner": standard(0.55, 2.19, 128_000, 0.14),
  "deepseek-v3": standard(0.28, 0.42, 128_000),
  "deepseek-chat": standard(0.28, 0.42, 128_000),
  "kimi-k2-5": standard(0.6, 2.5, 256_000, 0.15),
  "kimi-k2": standard(0.6, 2.5, 256_000, 0.15),
  "glm-4-7": standard(0.6, 2.2, 200_000, 0.11),
  "glm-4-5": standard(0.6, 2.2, 128_000, 0.11),
  "minimax-m2-5": standard(0.3, 1.2, 200_000, 0.03),
  "minimax-m2-1": standard(0.3, 1.2, 200_000, 0.03),
  "qwen3-coder": standard(0.3, 1.2, 256_000, 0.06),
};

const BUILTIN_KEYS = Object.keys(BUILTIN_RATES).sort((a, b) => b.length - a.length);
const FREE_RATE: ModelRate = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

export function normalizeModelKey(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return "";
  const slash = trimmed.lastIndexOf("/");
  const base = slash >= 0 ? trimmed.slice(slash + 1) : trimmed;
  return base.replace(/\./g, "-").replace(/@.*$/, "");
}

function boundaryPrefixMatch(model: string, pattern: string): boolean {
  if (!pattern) return false;
  if (model === pattern) return true;
  if (!model.startsWith(pattern)) return false;
  const ch = model.charAt(pattern.length);
  return ch === "-" || ch === ":" || ch === "_" || ch === "@";
}

function lookupExternal(
  normalized: string,
  rawLower: string,
  externalRates?: Readonly<Record<string, ModelRate>>,
): ModelRate | null {
  if (!externalRates) return null;
  if (externalRates[rawLower]) return externalRates[rawLower]!;
  if (externalRates[normalized]) return externalRates[normalized]!;
  // Strip trailing YYYYMMDD / latest date stamp (e.g. claude-sonnet-4-5-20250929 -> claude-sonnet-4-5)
  const stripped = normalized.replace(/-(?:\d{8}|latest)$/, "");
  if (stripped !== normalized && externalRates[stripped]) {
    return externalRates[stripped]!;
  }
  return null;
}

export function resolveModelRate(
  rawModel: string,
  customPrices?: readonly CustomModelPrice[],
  externalRates?: Readonly<Record<string, ModelRate>>,
  depth = 0,
): ModelRate | null {
  if (depth > 4) return null;
  const rawLower = rawModel.trim().toLowerCase();
  const norm = normalizeModelKey(rawModel);
  if (!norm || norm === "unknown" || norm === "<synthetic>") return null;

  // 1. Custom per-model override / alias mapping (highest priority)
  if (customPrices && customPrices.length > 0) {
    const sorted = [...customPrices].sort(
      (a, b) => normalizeModelKey(b.model).length - normalizeModelKey(a.model).length,
    );
    for (const custom of sorted) {
      const pattern = normalizeModelKey(custom.model);
      if (!boundaryPrefixMatch(norm, pattern)) continue;
      const mapNorm = custom.mapTo ? normalizeModelKey(custom.mapTo) : "";
      const base =
        custom.mapTo && mapNorm !== pattern
          ? resolveModelRate(custom.mapTo, customPrices, externalRates, depth + 1)
          : lookupExternal(norm, rawLower, externalRates) ?? lookupBuiltin(norm);
      const input = custom.input ?? base?.input;
      const output = custom.output ?? base?.output;
      if (input === undefined && output === undefined && !base) continue;
      const effInput = input ?? 0;
      const effOutput = output ?? 0;
      return {
        input: effInput,
        output: effOutput,
        cacheRead: custom.cacheRead ?? base?.cacheRead ?? round4(effInput * 0.1),
        cacheWrite: custom.cacheWrite ?? base?.cacheWrite ?? effInput,
        cacheWriteLong: custom.cacheWriteLong ?? base?.cacheWriteLong,
        contextLimit: base?.contextLimit,
      };
    }
  }

  // 2. Explicit :free / -free suffix resolves to $0 before prefix lookup
  if (norm.endsWith(":free") || norm.endsWith("-free")) return FREE_RATE;

  // 3. External LiteLLM cached rates
  const ext = lookupExternal(norm, rawLower, externalRates);
  if (ext) return ext;

  // 4. Built-in canonical rate table
  return lookupBuiltin(norm);
}

function lookupBuiltin(norm: string): ModelRate | null {
  if (BUILTIN_RATES[norm]) return BUILTIN_RATES[norm]!;
  for (const key of BUILTIN_KEYS) {
    if (boundaryPrefixMatch(norm, key)) {
      // Do not silently match an unknown newer major/minor version onto an older family prefix
      const tail = norm.slice(key.length);
      if (/^-\d{1,2}($|-)/.test(tail) && !/^-\d{8}/.test(tail)) {
        continue;
      }
      return BUILTIN_RATES[key]!;
    }
  }
  return null;
}

export function estimateCost(
  rawModel: string,
  q: TokenCostQuery,
  customPrices?: readonly CustomModelPrice[],
  externalRates?: Readonly<Record<string, ModelRate>>,
): TokenCostResult {
  const input = Math.max(0, q.input);
  const output = Math.max(0, q.output);
  const cacheRead = Math.max(0, q.cacheRead);
  const cacheWriteLong = Math.max(0, Math.min(q.cacheWriteLong ?? 0, q.cacheWrite));
  const cacheWriteShort = Math.max(0, q.cacheWrite - cacheWriteLong);
  const reported = Math.max(0, q.reportedCost ?? 0);

  const rate = resolveModelRate(rawModel, customPrices, externalRates);
  const contextLimit = rate?.contextLimit ?? null;
  const totalBillable = input + output + cacheRead + cacheWriteShort + cacheWriteLong;

  const cacheSavingsUsd =
    rate && cacheRead > 0 ? Math.max(0, (cacheRead / MILLION) * (rate.input - rate.cacheRead)) : 0;

  if (reported > 0) {
    return {
      reportedCostUsd: reported,
      estimatedCostUsd: 0,
      costUsd: reported,
      cacheSavingsUsd,
      unpricedTokens: 0,
      source: "reported",
      contextLimit,
    };
  }

  if (!rate) {
    return {
      reportedCostUsd: 0,
      estimatedCostUsd: 0,
      costUsd: 0,
      cacheSavingsUsd: 0,
      unpricedTokens: totalBillable,
      source: "unpriced",
      contextLimit,
    };
  }

  const longWriteRate = rate.cacheWriteLong ?? rate.cacheWrite;
  const est =
    (input / MILLION) * rate.input +
    (output / MILLION) * rate.output +
    (cacheRead / MILLION) * rate.cacheRead +
    (cacheWriteShort / MILLION) * rate.cacheWrite +
    (cacheWriteLong / MILLION) * longWriteRate;

  return {
    reportedCostUsd: 0,
    estimatedCostUsd: est,
    costUsd: est,
    cacheSavingsUsd,
    unpricedTokens: 0,
    source: "estimated",
    contextLimit,
  };
}
