import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { normalizeModelKey, type ModelRate } from "../shared/pricing";
import { defaultPluginDataDir } from "./sqlite";

const LITELLM_URL =
  "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json";
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MILLION = 1_000_000;

export interface RateTableSnapshot {
  source: "litellm" | "builtin";
  fetchedAt: number | null;
  rates: Record<string, ModelRate>;
}

interface DiskCache {
  fetchedAt: number;
  rates: Record<string, ModelRate>;
}

export class PricingStore {
  private readonly cachePath: string;
  private snapshot: RateTableSnapshot = { source: "builtin", fetchedAt: null, rates: {} };
  private inflight: Promise<RateTableSnapshot> | null = null;

  constructor(cachePath = join(defaultPluginDataDir(), "litellm-rates.json")) {
    this.cachePath = cachePath;
    this.loadFromDisk();
  }

  current(): RateTableSnapshot {
    return this.snapshot;
  }

  private loadFromDisk(): void {
    try {
      const parsed = JSON.parse(readFileSync(this.cachePath, "utf8")) as Partial<DiskCache>;
      if (
        typeof parsed.fetchedAt === "number" &&
        parsed.rates &&
        typeof parsed.rates === "object" &&
        Object.keys(parsed.rates).length > 0
      ) {
        this.snapshot = {
          source: "litellm",
          fetchedAt: parsed.fetchedAt,
          rates: parsed.rates,
        };
      }
    } catch {
      /* no cache yet */
    }
  }

  async ensureFresh(allowNetwork: boolean, force = false): Promise<RateTableSnapshot> {
    if (!allowNetwork) return this.snapshot;
    const age = this.snapshot.fetchedAt ? Date.now() - this.snapshot.fetchedAt : Number.POSITIVE_INFINITY;
    if (!force && this.snapshot.source === "litellm" && age < CACHE_TTL_MS) {
      return this.snapshot;
    }
    if (this.inflight) return this.inflight;
    this.inflight = this.fetchNow().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private async fetchNow(): Promise<RateTableSnapshot> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10_000);
    try {
      const res = await fetch(LITELLM_URL, { signal: ctrl.signal });
      if (!res.ok) return this.snapshot;
      const raw = (await res.json()) as Record<string, Record<string, unknown>>;
      const rates: Record<string, ModelRate> = {};
      const normPriority = new Map<string, number>();

      const entryPriority = (keyLower: string): number => {
        if (!keyLower.includes("/")) return 3; // Canonical unprefixed entry wins
        if (
          keyLower.startsWith("anthropic/") ||
          keyLower.startsWith("openai/") ||
          keyLower.startsWith("gemini/") ||
          keyLower.startsWith("deepseek/")
        ) {
          return 2; // Direct first-party vendor prefix
        }
        return 1; // Third-party cloud/proxy resellers (bedrock, vertex_ai, openrouter, azure...)
      };

      for (const [key, entry] of Object.entries(raw)) {
        if (!entry || typeof entry !== "object") continue;
        // Never cross modality boundaries onto image/audio/embedding models
        const mode = typeof entry.mode === "string" ? entry.mode : "";
        if (mode && mode !== "chat" && mode !== "completion" && mode !== "responses") continue;
        const inPerTok = typeof entry.input_cost_per_token === "number" ? entry.input_cost_per_token : NaN;
        const outPerTok = typeof entry.output_cost_per_token === "number" ? entry.output_cost_per_token : NaN;
        if (!Number.isFinite(inPerTok) || !Number.isFinite(outPerTok)) continue;
        const input = inPerTok * MILLION;
        const output = outPerTok * MILLION;
        const crPerTok =
          typeof entry.cache_read_input_token_cost === "number"
            ? entry.cache_read_input_token_cost * MILLION
            : input * 0.1;
        const cwPerTok =
          typeof entry.cache_creation_input_token_cost === "number"
            ? entry.cache_creation_input_token_cost * MILLION
            : input;
        const cwLong =
          typeof entry.cache_creation_input_token_cost_above_1hr === "number"
            ? entry.cache_creation_input_token_cost_above_1hr * MILLION
            : undefined;
        const contextLimit =
          typeof entry.max_input_tokens === "number" && entry.max_input_tokens > 0
            ? entry.max_input_tokens
            : typeof entry.max_tokens === "number" && entry.max_tokens > 0
              ? entry.max_tokens
              : undefined;
        const rate: ModelRate = {
          input,
          output,
          cacheRead: crPerTok,
          cacheWrite: cwPerTok,
          cacheWriteLong: cwLong,
          contextLimit,
        };
        const lower = key.toLowerCase();
        const norm = normalizeModelKey(key);
        rates[lower] = rate;
        if (norm) {
          const prio = entryPriority(lower);
          const prevPrio = normPriority.get(norm) ?? 0;
          if (prio > prevPrio) {
            rates[norm] = rate;
            normPriority.set(norm, prio);
          }
        }
      }
      if (Object.keys(rates).length > 50) {
        const fetchedAt = Date.now();
        this.snapshot = { source: "litellm", fetchedAt, rates };
        mkdirSync(dirname(this.cachePath), { recursive: true, mode: 0o700 });
        writeFileSync(this.cachePath, JSON.stringify({ fetchedAt, rates }), "utf8");
      }
    } catch {
      /* stay gracefully on cached/builtin rates */
    } finally {
      clearTimeout(timer);
    }
    return this.snapshot;
  }
}
