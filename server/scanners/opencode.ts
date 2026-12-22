import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { loadSqlite, type SqliteDatabase, type StoredCallRow } from "../sqlite";
import type { ProviderScanResult, ScanRunContext } from "./types";
import { clipText, computeTps, num, plausibleEstimatedLatencyMs, statDbWithWal } from "./util";

export const OPENCODE_PROVIDER = "opencode";

function hasTable(db: SqliteDatabase, name: string): boolean {
  try {
    return (
      db
        .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1")
        .all(name).length > 0
    );
  } catch {
    return false;
  }
}

function extractModel(data: Record<string, unknown>, fallback?: string | null): string {
  if (typeof data.modelID === "string" && data.modelID) return data.modelID;
  if (typeof data.model === "string" && data.model) return data.model;
  if (data.model && typeof data.model === "object") {
    const m = data.model as Record<string, unknown>;
    if (typeof m.id === "string" && m.id) return m.id;
    if (typeof m.modelID === "string" && m.modelID) return m.modelID;
  }
  if (typeof fallback === "string" && fallback) {
    try {
      const p = JSON.parse(fallback) as Record<string, unknown>;
      if (typeof p.id === "string" && p.id) return p.id;
    } catch {
      /* ignore */
    }
  }
  return "unknown";
}

export async function scanOpenCode(ctx: ScanRunContext): Promise<ProviderScanResult> {
  const dataHome = ctx.env.XDG_DATA_HOME?.trim() || join(homedir(), ".local", "share");
  const dbPath = join(dataHome, "opencode", "opencode.db");
  const errors: ProviderScanResult["errors"] = [];

  if (!existsSync(dbPath)) {
    return { provider: OPENCODE_PROVIDER, filesScanned: 0, rowsUpserted: 0, errors };
  }

  const info = await statDbWithWal(dbPath);
  if (!info) {
    return { provider: OPENCODE_PROVIDER, filesScanned: 0, rowsUpserted: 0, errors };
  }
  if ("error" in info) {
    errors.push({ source: dbPath, message: info.error });
    return { provider: OPENCODE_PROVIDER, filesScanned: 0, rowsUpserted: 0, errors };
  }

  const cp = ctx.fullRescan ? null : ctx.store.getCheckpoint(dbPath);
  if (cp && cp.size === info.size && cp.mtimeMs === info.mtimeMs) {
    return { provider: OPENCODE_PROVIDER, filesScanned: 0, rowsUpserted: 0, errors };
  }

  const sqlite = loadSqlite();
  if (!sqlite) {
    errors.push({ source: dbPath, message: "node:sqlite unavailable (requires Node >= 22.5)" });
    return { provider: OPENCODE_PROVIDER, filesScanned: 0, rowsUpserted: 0, errors };
  }

  let db: SqliteDatabase | undefined;
  const rows: StoredCallRow[] = [];
  try {
    db = new sqlite.DatabaseSync(dbPath, { readOnly: true });
    const v2 = hasTable(db, "session_message");
    const v1 = hasTable(db, "message");

    const ingest = (
      rawRows: Array<{
        id: string;
        session_id: string;
        time_created: number;
        time_updated: number;
        data: string;
        session_title?: string | null;
        session_directory?: string | null;
        session_model?: string | null;
      }>,
      isV2: boolean,
    ) => {
      for (const r of rawRows) {
        let data: Record<string, unknown>;
        try {
          data = JSON.parse(r.data) as Record<string, unknown>;
        } catch {
          continue;
        }
        if (!isV2 && data.role !== "assistant") continue;
        const tokens = data.tokens as Record<string, unknown> | undefined;
        if (!tokens || typeof tokens !== "object") continue;
        const cache = (tokens.cache && typeof tokens.cache === "object"
          ? tokens.cache
          : {}) as Record<string, unknown>;
        const input = num(tokens.input);
        const output = num(tokens.output);
        const reasoning = num(tokens.reasoning);
        const cacheRead = num(cache.read);
        const cacheWrite = num(cache.write);
        const cost = num(data.cost);
        if (input + output + reasoning + cacheRead + cacheWrite === 0 && cost === 0) continue;

        const timeObj = data.time as Record<string, unknown> | undefined;
        const created = num(timeObj?.created) || num(r.time_created);
        const completed = num(timeObj?.completed) || num(r.time_updated);
        if (created <= 0) continue;

        const durMs =
          completed > created ? plausibleEstimatedLatencyMs(completed - created) : null;
        const effOutput = output + reasoning;
        const tps = computeTps(effOutput, durMs);
        const pathObj = data.path as Record<string, unknown> | undefined;
        const cwd =
          (typeof pathObj?.cwd === "string" && pathObj.cwd) ||
          (typeof r.session_directory === "string" && r.session_directory) ||
          "";

        rows.push({
          callKey: `opencode:${r.id}`,
          ts: created,
          provider: OPENCODE_PROVIDER,
          model: extractModel(data, r.session_model),
          thinkingLevel: null,
          sessionId: r.session_id,
          parentSessionId: null,
          isSubagent: false,
          cwd,
          promptPreview: clipText(r.session_title ?? "", 120),
          input,
          output: effOutput,
          cacheRead,
          cacheWrite,
          cacheWriteLong: 0,
          reasoning,
          reportedCostUsd: cost,
          ttftMs: null,
          ttfatMs: null,
          durationMs: durMs,
          toolDurationMs: null,
          toolCount: 0,
          tps,
          speedFidelity: durMs != null ? "estimated" : "none",
          compacted: false,
          sourceFile: dbPath,
        });
      }
    };

    if (v2) {
      const q = db
        .prepare(
          `SELECT m.id, m.session_id, m.time_created, m.time_updated, m.data,
                  s.title AS session_title, s.directory AS session_directory, s.model AS session_model
           FROM session_message m
           LEFT JOIN session_v2 s ON s.id = m.session_id
           WHERE m.type IN ('assistant', 'compaction')`,
        )
        .all() as Array<{
          id: string;
          session_id: string;
          time_created: number;
          time_updated: number;
          data: string;
          session_title?: string | null;
          session_directory?: string | null;
          session_model?: string | null;
        }>;
      ingest(q, true);
    }

    if (v1) {
      const q = db
        .prepare(
          `SELECT m.id, m.session_id, m.time_created, m.time_updated, m.data,
                  s.title AS session_title, s.directory AS session_directory
           FROM message m
           LEFT JOIN session s ON s.id = m.session_id`,
        )
        .all() as Array<{
          id: string;
          session_id: string;
          time_created: number;
          time_updated: number;
          data: string;
          session_title?: string | null;
          session_directory?: string | null;
        }>;
      ingest(q, false);
    }
  } catch (err) {
    errors.push({ source: dbPath, message: err instanceof Error ? err.message : String(err) });
    return { provider: OPENCODE_PROVIDER, filesScanned: 0, rowsUpserted: 0, errors };
  } finally {
    db?.close();
  }

  const upserted = rows.length > 0 ? ctx.store.upsertCalls(rows) : 0;
  ctx.store.setCheckpoint({
    filePath: dbPath,
    provider: OPENCODE_PROVIDER,
    size: info.size,
    mtimeMs: info.mtimeMs,
    byteOffset: info.size,
    metaJson: "{}",
    lastScanAt: Date.now(),
  });

  return { provider: OPENCODE_PROVIDER, filesScanned: 1, rowsUpserted: upserted, errors };
}
