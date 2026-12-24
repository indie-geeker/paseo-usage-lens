import { mkdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export interface SqliteStatement {
  all(...params: unknown[]): unknown[];
  get(...params: unknown[]): unknown;
  run(...params: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint };
}

export interface SqliteDatabase {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
  close(): void;
}

export interface SqliteModule {
  DatabaseSync: new (path: string, options?: { readOnly?: boolean }) => SqliteDatabase;
}

let cachedModule: SqliteModule | null | undefined;

export function loadSqlite(): SqliteModule | null {
  if (cachedModule !== undefined) return cachedModule;
  try {
    const req = createRequire(join(process.cwd(), "studio-sqlite.cjs"));
    cachedModule = req("node:sqlite") as SqliteModule;
  } catch {
    cachedModule = null;
  }
  return cachedModule;
}

export interface StoredCallRow {
  callKey: string;
  ts: number;
  provider: string;
  model: string;
  thinkingLevel: string | null;
  sessionId: string;
  parentSessionId: string | null;
  isSubagent: boolean;
  cwd: string;
  promptPreview: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cacheWriteLong: number;
  reasoning: number;
  reportedCostUsd: number;
  ttftMs: number | null;
  ttfatMs: number | null;
  durationMs: number | null;
  toolDurationMs: number | null;
  toolCount: number;
  tps: number | null;
  speedFidelity: "exact" | "estimated" | "none";
  compacted: boolean;
  sourceFile: string | null;
}

export interface StoredLiveTurn {
  turnKey: string;
  agentId: string;
  workspaceId: string | null;
  parentAgentId: string | null;
  turnId: string;
  sessionId: string | null;
  provider: string;
  model: string;
  thinkingLevel: string | null;
  cwd: string;
  promptPreview: string;
  startedAt: number;
  firstTokenAt: number | null;
  firstAnswerAt: number | null;
  endedAt: number | null;
  ttftMs: number | null;
  ttfatMs: number | null;
  durationMs: number | null;
  toolDurationMs: number;
  toolCount: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  reasoning: number;
  reportedCostUsd: number;
  contextTokens: number;
  tps: number | null;
  compacted: boolean;
  outcome: string;
}

export interface FileCheckpoint {
  filePath: string;
  provider: string;
  size: number;
  mtimeMs: number;
  byteOffset: number;
  metaJson: string;
  lastScanAt: number;
}

export function defaultPluginDataDir(env: NodeJS.ProcessEnv = process.env): string {
  const paseoHome = env.PASEO_HOME?.trim() || join(homedir(), ".paseo");
  return join(paseoHome, "plugin-data", "paseo-usage-lens");
}

export interface HistoryImportCutoffs {
  globalMs: number | null;
  byProvider: Record<string, number>;
}

export interface ClearHistoryStoreOptions {
  beforeMs: number | null;
  provider?: string | null;
  preventReimport?: boolean;
  vacuum?: boolean;
  now?: number;
}

export interface ClearHistoryStoreResult {
  deletedCalls: number;
  deletedLiveTurns: number;
  cutoffAppliedMs: number | null;
}

export interface RawStorageStats {
  totalCalls: number;
  totalLiveTurns: number;
  dbBytes: number;
  oldestTs: number | null;
  newestTs: number | null;
  byProvider: Array<{ provider: string; calls: number; liveTurns: number }>;
  globalCutoffMs: number | null;
  providerCutoffsMs: Record<string, number>;
}

const HISTORY_CUTOFFS_KV_KEY = "history_import_cutoffs";

export class StudioStore {
  private db: SqliteDatabase | null = null;
  private cutoffCache: HistoryImportCutoffs | null = null;
  readonly dbPath: string;

  constructor(dbPath = join(defaultPluginDataDir(), "usage-lens.db")) {
    this.dbPath = dbPath;
  }

  open(): boolean {
    if (this.db) return true;
    const sqlite = loadSqlite();
    if (!sqlite) return false;
    mkdirSync(dirname(this.dbPath), { recursive: true, mode: 0o700 });
    const db = new sqlite.DatabaseSync(this.dbPath);
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("PRAGMA synchronous = NORMAL;");
    db.exec("PRAGMA temp_store = MEMORY;");
    db.exec(`
      CREATE TABLE IF NOT EXISTS usage_calls (
        call_key TEXT PRIMARY KEY,
        ts INTEGER NOT NULL,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        thinking_level TEXT,
        session_id TEXT NOT NULL,
        parent_session_id TEXT,
        is_subagent INTEGER NOT NULL DEFAULT 0,
        cwd TEXT NOT NULL DEFAULT '',
        prompt_preview TEXT NOT NULL DEFAULT '',
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        cache_read_tokens INTEGER NOT NULL DEFAULT 0,
        cache_write_tokens INTEGER NOT NULL DEFAULT 0,
        cache_write_long_tokens INTEGER NOT NULL DEFAULT 0,
        reasoning_tokens INTEGER NOT NULL DEFAULT 0,
        reported_cost_usd REAL NOT NULL DEFAULT 0,
        ttft_ms REAL,
        ttfat_ms REAL,
        duration_ms REAL,
        tool_duration_ms REAL,
        tool_count INTEGER NOT NULL DEFAULT 0,
        tps REAL,
        speed_fidelity TEXT NOT NULL DEFAULT 'none',
        compacted INTEGER NOT NULL DEFAULT 0,
        source_file TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_calls_ts ON usage_calls(ts);
      CREATE INDEX IF NOT EXISTS idx_calls_provider_ts ON usage_calls(provider, ts);
      CREATE INDEX IF NOT EXISTS idx_calls_model_ts ON usage_calls(model, ts);
      CREATE INDEX IF NOT EXISTS idx_calls_session ON usage_calls(session_id, ts);

      CREATE TABLE IF NOT EXISTS live_turns (
        turn_key TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL,
        workspace_id TEXT,
        parent_agent_id TEXT,
        turn_id TEXT NOT NULL,
        session_id TEXT,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        thinking_level TEXT,
        cwd TEXT NOT NULL DEFAULT '',
        prompt_preview TEXT NOT NULL DEFAULT '',
        started_at INTEGER NOT NULL,
        first_token_at INTEGER,
        first_answer_at INTEGER,
        ended_at INTEGER,
        ttft_ms REAL,
        ttfat_ms REAL,
        duration_ms REAL,
        tool_duration_ms REAL NOT NULL DEFAULT 0,
        tool_count INTEGER NOT NULL DEFAULT 0,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        cache_read_tokens INTEGER NOT NULL DEFAULT 0,
        cache_write_tokens INTEGER NOT NULL DEFAULT 0,
        reasoning_tokens INTEGER NOT NULL DEFAULT 0,
        reported_cost_usd REAL NOT NULL DEFAULT 0,
        context_tokens INTEGER NOT NULL DEFAULT 0,
        tps REAL,
        compacted INTEGER NOT NULL DEFAULT 0,
        outcome TEXT NOT NULL DEFAULT 'completed'
      );
      CREATE INDEX IF NOT EXISTS idx_live_started ON live_turns(started_at);
      CREATE INDEX IF NOT EXISTS idx_live_agent ON live_turns(agent_id, started_at);
      CREATE INDEX IF NOT EXISTS idx_live_session ON live_turns(session_id, started_at);

      CREATE TABLE IF NOT EXISTS scan_files (
        file_path TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        size INTEGER NOT NULL,
        mtime_ms REAL NOT NULL,
        byte_offset INTEGER NOT NULL,
        meta_json TEXT NOT NULL DEFAULT '{}',
        last_scan_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS kv_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
    this.db = db;
    return true;
  }

  close(): void {
    if (this.db) {
      try {
        this.db.close();
      } catch {
        /* ignore */
      }
      this.db = null;
    }
    this.cutoffCache = null;
  }

  getCheckpoint(filePath: string): FileCheckpoint | null {
    if (!this.db) return null;
    const row = this.db
      .prepare(
        "SELECT file_path, provider, size, mtime_ms, byte_offset, meta_json, last_scan_at FROM scan_files WHERE file_path = ?",
      )
      .get(filePath) as
      | {
          file_path: string;
          provider: string;
          size: number;
          mtime_ms: number;
          byte_offset: number;
          meta_json: string;
          last_scan_at: number;
        }
      | undefined;
    if (!row) return null;
    return {
      filePath: row.file_path,
      provider: row.provider,
      size: row.size,
      mtimeMs: row.mtime_ms,
      byteOffset: row.byte_offset,
      metaJson: row.meta_json,
      lastScanAt: row.last_scan_at,
    };
  }

  setCheckpoint(cp: FileCheckpoint): void {
    if (!this.db) return;
    this.db
      .prepare(
        `INSERT INTO scan_files (file_path, provider, size, mtime_ms, byte_offset, meta_json, last_scan_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(file_path) DO UPDATE SET
           provider = excluded.provider,
           size = excluded.size,
           mtime_ms = excluded.mtime_ms,
           byte_offset = excluded.byte_offset,
           meta_json = excluded.meta_json,
           last_scan_at = excluded.last_scan_at`,
      )
      .run(
        cp.filePath,
        cp.provider,
        cp.size,
        cp.mtimeMs,
        cp.byteOffset,
        cp.metaJson,
        cp.lastScanAt,
      );
  }

  clearCheckpoints(): void {
    if (!this.db) return;
    this.db.exec("DELETE FROM scan_files;");
  }

  upsertCalls(rows: readonly StoredCallRow[]): number {
    if (!this.db || rows.length === 0) return 0;
    const cutoffs = this.getHistoryCutoffs();
    const hasCutoffs =
      cutoffs.globalMs != null || Object.keys(cutoffs.byProvider).length > 0;
    const effectiveRows = hasCutoffs
      ? rows.filter((r) => {
          const cutoff = Math.max(cutoffs.globalMs ?? 0, cutoffs.byProvider[r.provider] ?? 0);
          return cutoff <= 0 || r.ts >= cutoff;
        })
      : rows;
    if (effectiveRows.length === 0) return 0;

    const stmt = this.db.prepare(`
      INSERT INTO usage_calls (
        call_key, ts, provider, model, thinking_level,
        session_id, parent_session_id, is_subagent, cwd, prompt_preview,
        input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
        cache_write_long_tokens, reasoning_tokens, reported_cost_usd,
        ttft_ms, ttfat_ms, duration_ms, tool_duration_ms, tool_count,
        tps, speed_fidelity, compacted, source_file
      ) VALUES (
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?
      )
      ON CONFLICT(call_key) DO UPDATE SET
        ts = excluded.ts,
        model = CASE WHEN excluded.model != 'unknown' THEN excluded.model ELSE usage_calls.model END,
        thinking_level = COALESCE(excluded.thinking_level, usage_calls.thinking_level),
        parent_session_id = COALESCE(excluded.parent_session_id, usage_calls.parent_session_id),
        is_subagent = MAX(usage_calls.is_subagent, excluded.is_subagent),
        cwd = CASE WHEN excluded.cwd != '' THEN excluded.cwd ELSE usage_calls.cwd END,
        prompt_preview = CASE WHEN excluded.prompt_preview != '' THEN excluded.prompt_preview ELSE usage_calls.prompt_preview END,
        input_tokens = MAX(usage_calls.input_tokens, excluded.input_tokens),
        output_tokens = MAX(usage_calls.output_tokens, excluded.output_tokens),
        cache_read_tokens = MAX(usage_calls.cache_read_tokens, excluded.cache_read_tokens),
        cache_write_tokens = MAX(usage_calls.cache_write_tokens, excluded.cache_write_tokens),
        cache_write_long_tokens = MAX(usage_calls.cache_write_long_tokens, excluded.cache_write_long_tokens),
        reasoning_tokens = MAX(usage_calls.reasoning_tokens, excluded.reasoning_tokens),
        reported_cost_usd = MAX(usage_calls.reported_cost_usd, excluded.reported_cost_usd),
        ttft_ms = CASE
          WHEN usage_calls.speed_fidelity = 'exact' THEN usage_calls.ttft_ms
          WHEN excluded.ttft_ms IS NOT NULL THEN excluded.ttft_ms
          ELSE usage_calls.ttft_ms END,
        ttfat_ms = CASE
          WHEN usage_calls.speed_fidelity = 'exact' THEN usage_calls.ttfat_ms
          WHEN excluded.ttfat_ms IS NOT NULL THEN excluded.ttfat_ms
          ELSE usage_calls.ttfat_ms END,
        duration_ms = COALESCE(excluded.duration_ms, usage_calls.duration_ms),
        tool_duration_ms = COALESCE(excluded.tool_duration_ms, usage_calls.tool_duration_ms),
        tool_count = MAX(usage_calls.tool_count, excluded.tool_count),
        tps = CASE
          WHEN usage_calls.speed_fidelity = 'exact' THEN usage_calls.tps
          WHEN excluded.tps IS NOT NULL THEN excluded.tps
          ELSE usage_calls.tps END,
        speed_fidelity = CASE
          WHEN usage_calls.speed_fidelity = 'exact' OR excluded.speed_fidelity = 'exact' THEN 'exact'
          WHEN usage_calls.speed_fidelity = 'estimated' OR excluded.speed_fidelity = 'estimated' THEN 'estimated'
          ELSE 'none' END,
        compacted = MAX(usage_calls.compacted, excluded.compacted),
        source_file = COALESCE(excluded.source_file, usage_calls.source_file)
    `);

    this.db.exec("BEGIN");
    let count = 0;
    try {
      for (const r of effectiveRows) {
        stmt.run(
          r.callKey,
          Math.round(r.ts),
          r.provider,
          r.model || "unknown",
          r.thinkingLevel,
          r.sessionId,
          r.parentSessionId,
          r.isSubagent ? 1 : 0,
          r.cwd,
          r.promptPreview,
          Math.round(r.input),
          Math.round(r.output),
          Math.round(r.cacheRead),
          Math.round(r.cacheWrite),
          Math.round(r.cacheWriteLong),
          Math.round(r.reasoning),
          r.reportedCostUsd,
          r.ttftMs,
          r.ttfatMs,
          r.durationMs,
          r.toolDurationMs,
          Math.round(r.toolCount),
          r.tps,
          r.speedFidelity,
          r.compacted ? 1 : 0,
          r.sourceFile,
        );
        count += 1;
      }
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
    return count;
  }

  upsertLiveTurn(turn: StoredLiveTurn): void {
    if (!this.db) return;
    this.db
      .prepare(
        `INSERT INTO live_turns (
          turn_key, agent_id, workspace_id, parent_agent_id, turn_id, session_id,
          provider, model, thinking_level, cwd, prompt_preview,
          started_at, first_token_at, first_answer_at, ended_at,
          ttft_ms, ttfat_ms, duration_ms, tool_duration_ms, tool_count,
          input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
          reasoning_tokens, reported_cost_usd, context_tokens, tps, compacted, outcome
        ) VALUES (
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?
        )
        ON CONFLICT(turn_key) DO UPDATE SET
          workspace_id = COALESCE(excluded.workspace_id, live_turns.workspace_id),
          parent_agent_id = COALESCE(excluded.parent_agent_id, live_turns.parent_agent_id),
          session_id = COALESCE(excluded.session_id, live_turns.session_id),
          model = CASE WHEN excluded.model != 'unknown' THEN excluded.model ELSE live_turns.model END,
          thinking_level = COALESCE(excluded.thinking_level, live_turns.thinking_level),
          prompt_preview = CASE WHEN excluded.prompt_preview != '' THEN excluded.prompt_preview ELSE live_turns.prompt_preview END,
          first_token_at = COALESCE(live_turns.first_token_at, excluded.first_token_at),
          first_answer_at = COALESCE(live_turns.first_answer_at, excluded.first_answer_at),
          ended_at = COALESCE(excluded.ended_at, live_turns.ended_at),
          ttft_ms = COALESCE(live_turns.ttft_ms, excluded.ttft_ms),
          ttfat_ms = COALESCE(live_turns.ttfat_ms, excluded.ttfat_ms),
          duration_ms = COALESCE(excluded.duration_ms, live_turns.duration_ms),
          tool_duration_ms = MAX(live_turns.tool_duration_ms, excluded.tool_duration_ms),
          tool_count = MAX(live_turns.tool_count, excluded.tool_count),
          input_tokens = MAX(live_turns.input_tokens, excluded.input_tokens),
          output_tokens = MAX(live_turns.output_tokens, excluded.output_tokens),
          cache_read_tokens = MAX(live_turns.cache_read_tokens, excluded.cache_read_tokens),
          cache_write_tokens = MAX(live_turns.cache_write_tokens, excluded.cache_write_tokens),
          reasoning_tokens = MAX(live_turns.reasoning_tokens, excluded.reasoning_tokens),
          reported_cost_usd = MAX(live_turns.reported_cost_usd, excluded.reported_cost_usd),
          context_tokens = MAX(live_turns.context_tokens, excluded.context_tokens),
          tps = COALESCE(excluded.tps, live_turns.tps),
          compacted = MAX(live_turns.compacted, excluded.compacted),
          outcome = excluded.outcome`,
      )
      .run(
        turn.turnKey,
        turn.agentId,
        turn.workspaceId,
        turn.parentAgentId,
        turn.turnId,
        turn.sessionId,
        turn.provider,
        turn.model || "unknown",
        turn.thinkingLevel,
        turn.cwd,
        turn.promptPreview,
        Math.round(turn.startedAt),
        turn.firstTokenAt ? Math.round(turn.firstTokenAt) : null,
        turn.firstAnswerAt ? Math.round(turn.firstAnswerAt) : null,
        turn.endedAt ? Math.round(turn.endedAt) : null,
        turn.ttftMs,
        turn.ttfatMs,
        turn.durationMs,
        turn.toolDurationMs,
        Math.round(turn.toolCount),
        Math.round(turn.input),
        Math.round(turn.output),
        Math.round(turn.cacheRead),
        Math.round(turn.cacheWrite),
        Math.round(turn.reasoning),
        turn.reportedCostUsd,
        Math.round(turn.contextTokens),
        turn.tps,
        turn.compacted ? 1 : 0,
        turn.outcome,
      );
  }

  queryCalls(fromMs: number, toMs: number): StoredCallRow[] {
    if (!this.db) return [];
    const rows = this.db
      .prepare(
        `SELECT * FROM usage_calls WHERE ts >= ? AND ts <= ? ORDER BY ts ASC`,
      )
      .all(Math.floor(fromMs), Math.ceil(toMs)) as Record<string, unknown>[];
    return rows.map(mapDbCallRow);
  }

  queryAllCallsSince(fromMs: number): StoredCallRow[] {
    if (!this.db) return [];
    const rows = this.db
      .prepare(`SELECT * FROM usage_calls WHERE ts >= ? ORDER BY ts ASC`)
      .all(Math.floor(fromMs)) as Record<string, unknown>[];
    return rows.map(mapDbCallRow);
  }

  queryLiveTurns(fromMs: number, toMs: number): StoredLiveTurn[] {
    if (!this.db) return [];
    const rows = this.db
      .prepare(`SELECT * FROM live_turns WHERE started_at >= ? AND started_at <= ? ORDER BY started_at ASC`)
      .all(Math.floor(fromMs), Math.ceil(toMs)) as Record<string, unknown>[];
    return rows.map(mapDbLiveTurn);
  }

  queryLiveTurnsSince(fromMs: number): StoredLiveTurn[] {
    if (!this.db) return [];
    const rows = this.db
      .prepare(`SELECT * FROM live_turns WHERE started_at >= ? ORDER BY started_at ASC`)
      .all(Math.floor(fromMs)) as Record<string, unknown>[];
    return rows.map(mapDbLiveTurn);
  }

  getProviderRecordCounts(): Record<string, { files: number; records: number; lastScanAt: number | null }> {
    const out: Record<string, { files: number; records: number; lastScanAt: number | null }> = {};
    if (!this.db) return out;
    const callCounts = this.db
      .prepare(`SELECT provider, COUNT(*) AS cnt FROM usage_calls GROUP BY provider`)
      .all() as { provider: string; cnt: number }[];
    for (const r of callCounts) {
      out[r.provider] = { files: 0, records: Number(r.cnt) || 0, lastScanAt: null };
    }
    const fileCounts = this.db
      .prepare(`SELECT provider, COUNT(*) AS cnt, MAX(last_scan_at) AS last_at FROM scan_files GROUP BY provider`)
      .all() as { provider: string; cnt: number; last_at: number | null }[];
    for (const r of fileCounts) {
      const cur = out[r.provider] ?? { files: 0, records: 0, lastScanAt: null };
      cur.files = Number(r.cnt) || 0;
      cur.lastScanAt = r.last_at != null ? Number(r.last_at) : null;
      out[r.provider] = cur;
    }
    return out;
  }

  pruneOldArchive(retentionDays: number, now = Date.now()): number {
    if (!this.db || retentionDays <= 0) return 0;
    const cutoff = now - retentionDays * 86_400_000;
    const r1 = this.db.prepare("DELETE FROM usage_calls WHERE ts < ?").run(cutoff);
    this.db.prepare("DELETE FROM live_turns WHERE started_at < ?").run(cutoff);
    return Number(r1.changes);
  }

  getHistoryCutoffs(): HistoryImportCutoffs {
    if (this.cutoffCache) {
      return {
        globalMs: this.cutoffCache.globalMs,
        byProvider: { ...this.cutoffCache.byProvider },
      };
    }
    const empty: HistoryImportCutoffs = { globalMs: null, byProvider: {} };
    if (!this.db) return empty;
    const raw = this.getKv(HISTORY_CUTOFFS_KV_KEY);
    if (!raw) {
      this.cutoffCache = empty;
      return { globalMs: null, byProvider: {} };
    }
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const globalMs =
        typeof parsed.globalMs === "number" && Number.isFinite(parsed.globalMs) && parsed.globalMs > 0
          ? Math.floor(parsed.globalMs)
          : null;
      const byProvider: Record<string, number> = {};
      if (parsed.byProvider && typeof parsed.byProvider === "object") {
        for (const [k, v] of Object.entries(parsed.byProvider as Record<string, unknown>)) {
          if (typeof v === "number" && Number.isFinite(v) && v > 0) {
            const floored = Math.floor(v);
            if (globalMs == null || floored > globalMs) {
              byProvider[k] = floored;
            }
          }
        }
      }
      this.cutoffCache = { globalMs, byProvider };
    } catch {
      this.cutoffCache = empty;
    }
    return {
      globalMs: this.cutoffCache.globalMs,
      byProvider: { ...this.cutoffCache.byProvider },
    };
  }

  private writeHistoryCutoffs(next: HistoryImportCutoffs): void {
    const cleanByProvider: Record<string, number> = {};
    for (const [k, v] of Object.entries(next.byProvider)) {
      if (Number.isFinite(v) && v > 0 && (next.globalMs == null || v > next.globalMs)) {
        cleanByProvider[k] = Math.floor(v);
      }
    }
    const normalized: HistoryImportCutoffs = {
      globalMs:
        next.globalMs != null && Number.isFinite(next.globalMs) && next.globalMs > 0
          ? Math.floor(next.globalMs)
          : null,
      byProvider: cleanByProvider,
    };
    this.setKv(HISTORY_CUTOFFS_KV_KEY, JSON.stringify(normalized));
    this.cutoffCache = normalized;
  }

  resetHistoryCutoff(provider?: string | null): void {
    if (!this.db) return;
    const target = provider && provider !== "all" ? provider : null;
    const cur = this.getHistoryCutoffs();
    if (target) {
      delete cur.byProvider[target];
      this.writeHistoryCutoffs(cur);
      this.db.prepare("DELETE FROM scan_files WHERE provider = ?").run(target);
    } else {
      this.writeHistoryCutoffs({ globalMs: null, byProvider: {} });
      this.db.exec("DELETE FROM scan_files;");
    }
  }

  clearHistory(opts: ClearHistoryStoreOptions): ClearHistoryStoreResult {
    if (!this.db) {
      return { deletedCalls: 0, deletedLiveTurns: 0, cutoffAppliedMs: null };
    }
    const now = opts.now ?? Date.now();
    const providerFilter = opts.provider && opts.provider !== "all" ? opts.provider : null;
    const preventReimport = opts.preventReimport !== false;
    const beforeMs =
      opts.beforeMs != null && Number.isFinite(opts.beforeMs) && opts.beforeMs > 0
        ? Math.floor(opts.beforeMs)
        : null;

    let deletedCalls = 0;
    let deletedLiveTurns = 0;
    let cutoffAppliedMs: number | null = null;

    this.db.exec("BEGIN");
    try {
      if (beforeMs === null) {
        if (providerFilter) {
          deletedCalls = Number(
            this.db.prepare("DELETE FROM usage_calls WHERE provider = ?").run(providerFilter).changes,
          );
          deletedLiveTurns = Number(
            this.db.prepare("DELETE FROM live_turns WHERE provider = ?").run(providerFilter).changes,
          );
          if (!preventReimport) {
            this.db.prepare("DELETE FROM scan_files WHERE provider = ?").run(providerFilter);
          }
        } else {
          deletedCalls = Number(this.db.prepare("DELETE FROM usage_calls").run().changes);
          deletedLiveTurns = Number(this.db.prepare("DELETE FROM live_turns").run().changes);
          if (!preventReimport) {
            this.db.exec("DELETE FROM scan_files;");
          }
        }
        if (preventReimport) {
          cutoffAppliedMs = Math.floor(now);
        }
      } else {
        if (providerFilter) {
          deletedCalls = Number(
            this.db
              .prepare("DELETE FROM usage_calls WHERE provider = ? AND ts < ?")
              .run(providerFilter, beforeMs).changes,
          );
          deletedLiveTurns = Number(
            this.db
              .prepare("DELETE FROM live_turns WHERE provider = ? AND started_at < ?")
              .run(providerFilter, beforeMs).changes,
          );
        } else {
          deletedCalls = Number(
            this.db.prepare("DELETE FROM usage_calls WHERE ts < ?").run(beforeMs).changes,
          );
          deletedLiveTurns = Number(
            this.db.prepare("DELETE FROM live_turns WHERE started_at < ?").run(beforeMs).changes,
          );
        }
        if (preventReimport) {
          cutoffAppliedMs = Math.min(beforeMs, Math.floor(now));
        }
      }

      if (cutoffAppliedMs != null) {
        const cur = this.getHistoryCutoffs();
        if (providerFilter) {
          cur.byProvider[providerFilter] = Math.max(
            cur.byProvider[providerFilter] ?? 0,
            cutoffAppliedMs,
          );
        } else {
          cur.globalMs = Math.max(cur.globalMs ?? 0, cutoffAppliedMs);
        }
        this.writeHistoryCutoffs(cur);
      }

      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }

    if (opts.vacuum !== false && (deletedCalls > 0 || deletedLiveTurns > 0)) {
      try {
        this.db.exec("VACUUM;");
        this.db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
      } catch {
        /* ignore vacuum error if db is busy */
      }
    }

    return { deletedCalls, deletedLiveTurns, cutoffAppliedMs };
  }

  getStorageStats(): RawStorageStats {
    const cutoffs = this.getHistoryCutoffs();
    const empty: RawStorageStats = {
      totalCalls: 0,
      totalLiveTurns: 0,
      dbBytes: this.computeDbBytes(),
      oldestTs: null,
      newestTs: null,
      byProvider: [],
      globalCutoffMs: cutoffs.globalMs,
      providerCutoffsMs: cutoffs.byProvider,
    };
    if (!this.db) return empty;

    const callAgg = this.db
      .prepare("SELECT COUNT(*) AS cnt, MIN(ts) AS min_ts, MAX(ts) AS max_ts FROM usage_calls")
      .get() as { cnt: number; min_ts: number | null; max_ts: number | null } | undefined;
    const liveAgg = this.db
      .prepare(
        "SELECT COUNT(*) AS cnt, MIN(started_at) AS min_ts, MAX(started_at) AS max_ts FROM live_turns",
      )
      .get() as { cnt: number; min_ts: number | null; max_ts: number | null } | undefined;

    const minCandidates = [callAgg?.min_ts, liveAgg?.min_ts].filter(
      (v): v is number => typeof v === "number" && Number.isFinite(v),
    );
    const maxCandidates = [callAgg?.max_ts, liveAgg?.max_ts].filter(
      (v): v is number => typeof v === "number" && Number.isFinite(v),
    );

    const byProv = new Map<string, { calls: number; liveTurns: number }>();
    const callByProv = this.db
      .prepare("SELECT provider, COUNT(*) AS cnt FROM usage_calls GROUP BY provider")
      .all() as Array<{ provider: string; cnt: number }>;
    for (const r of callByProv) {
      byProv.set(r.provider, { calls: Number(r.cnt) || 0, liveTurns: 0 });
    }
    const liveByProv = this.db
      .prepare("SELECT provider, COUNT(*) AS cnt FROM live_turns GROUP BY provider")
      .all() as Array<{ provider: string; cnt: number }>;
    for (const r of liveByProv) {
      const cur = byProv.get(r.provider) ?? { calls: 0, liveTurns: 0 };
      cur.liveTurns = Number(r.cnt) || 0;
      byProv.set(r.provider, cur);
    }

    const byProvider = [...byProv.entries()]
      .map(([provider, counts]) => ({
        provider,
        calls: counts.calls,
        liveTurns: counts.liveTurns,
      }))
      .sort((a, b) => b.calls + b.liveTurns - (a.calls + a.liveTurns));

    return {
      totalCalls: Number(callAgg?.cnt) || 0,
      totalLiveTurns: Number(liveAgg?.cnt) || 0,
      dbBytes: this.computeDbBytes(),
      oldestTs: minCandidates.length > 0 ? Math.min(...minCandidates) : null,
      newestTs: maxCandidates.length > 0 ? Math.max(...maxCandidates) : null,
      byProvider,
      globalCutoffMs: cutoffs.globalMs,
      providerCutoffsMs: cutoffs.byProvider,
    };
  }

  private computeDbBytes(): number {
    let total = 0;
    for (const suffix of ["", "-wal", "-shm"]) {
      try {
        total += statSync(`${this.dbPath}${suffix}`).size;
      } catch {
        /* file may not exist */
      }
    }
    return total;
  }

  getKv(key: string): string | null {
    if (!this.db) return null;
    const row = this.db.prepare("SELECT value FROM kv_meta WHERE key = ?").get(key) as
      | { value: string }
      | undefined;
    return row?.value ?? null;
  }

  setKv(key: string, value: string): void {
    if (!this.db) return;
    this.db
      .prepare(
        "INSERT INTO kv_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      )
      .run(key, value);
  }
}

function mapDbCallRow(r: Record<string, unknown>): StoredCallRow {
  const fidelity = r.speed_fidelity === "exact" || r.speed_fidelity === "estimated" ? r.speed_fidelity : "none";
  return {
    callKey: String(r.call_key),
    ts: Number(r.ts),
    provider: String(r.provider),
    model: String(r.model),
    thinkingLevel: typeof r.thinking_level === "string" ? r.thinking_level : null,
    sessionId: String(r.session_id),
    parentSessionId: typeof r.parent_session_id === "string" ? r.parent_session_id : null,
    isSubagent: Boolean(r.is_subagent),
    cwd: String(r.cwd ?? ""),
    promptPreview: String(r.prompt_preview ?? ""),
    input: Number(r.input_tokens) || 0,
    output: Number(r.output_tokens) || 0,
    cacheRead: Number(r.cache_read_tokens) || 0,
    cacheWrite: Number(r.cache_write_tokens) || 0,
    cacheWriteLong: Number(r.cache_write_long_tokens) || 0,
    reasoning: Number(r.reasoning_tokens) || 0,
    reportedCostUsd: Number(r.reported_cost_usd) || 0,
    ttftMs: typeof r.ttft_ms === "number" ? r.ttft_ms : null,
    ttfatMs: typeof r.ttfat_ms === "number" ? r.ttfat_ms : null,
    durationMs: typeof r.duration_ms === "number" ? r.duration_ms : null,
    toolDurationMs: typeof r.tool_duration_ms === "number" ? r.tool_duration_ms : null,
    toolCount: Number(r.tool_count) || 0,
    tps: typeof r.tps === "number" ? r.tps : null,
    speedFidelity: fidelity,
    compacted: Boolean(r.compacted),
    sourceFile: typeof r.source_file === "string" ? r.source_file : null,
  };
}

function mapDbLiveTurn(r: Record<string, unknown>): StoredLiveTurn {
  return {
    turnKey: String(r.turn_key),
    agentId: String(r.agent_id),
    workspaceId: typeof r.workspace_id === "string" ? r.workspace_id : null,
    parentAgentId: typeof r.parent_agent_id === "string" ? r.parent_agent_id : null,
    turnId: String(r.turn_id),
    sessionId: typeof r.session_id === "string" ? r.session_id : null,
    provider: String(r.provider),
    model: String(r.model),
    thinkingLevel: typeof r.thinking_level === "string" ? r.thinking_level : null,
    cwd: String(r.cwd ?? ""),
    promptPreview: String(r.prompt_preview ?? ""),
    startedAt: Number(r.started_at),
    firstTokenAt: typeof r.first_token_at === "number" ? r.first_token_at : null,
    firstAnswerAt: typeof r.first_answer_at === "number" ? r.first_answer_at : null,
    endedAt: typeof r.ended_at === "number" ? r.ended_at : null,
    ttftMs: typeof r.ttft_ms === "number" ? r.ttft_ms : null,
    ttfatMs: typeof r.ttfat_ms === "number" ? r.ttfat_ms : null,
    durationMs: typeof r.duration_ms === "number" ? r.duration_ms : null,
    toolDurationMs: Number(r.tool_duration_ms) || 0,
    toolCount: Number(r.tool_count) || 0,
    input: Number(r.input_tokens) || 0,
    output: Number(r.output_tokens) || 0,
    cacheRead: Number(r.cache_read_tokens) || 0,
    cacheWrite: Number(r.cache_write_tokens) || 0,
    reasoning: Number(r.reasoning_tokens) || 0,
    reportedCostUsd: Number(r.reported_cost_usd) || 0,
    contextTokens: Number(r.context_tokens) || 0,
    tps: typeof r.tps === "number" ? r.tps : null,
    compacted: Boolean(r.compacted),
    outcome: String(r.outcome ?? "completed"),
  };
}
