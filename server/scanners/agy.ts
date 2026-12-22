import { readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadSqlite, type SqliteModule, type StoredCallRow } from "../sqlite";
import type { ProviderScanResult, ScanRunContext } from "./types";
import { computeTps, plausibleEstimatedLatencyMs, statDbWithWal } from "./util";

export const AGY_PROVIDER = "agy";
const DB_FILE_RE = /^([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\.db$/i;
const PLANNER_RESPONSE = 15;

type WireValue = Uint8Array | number;
type WireFields = Map<number, WireValue>;

function readVarint(bytes: Uint8Array, offset: number): [number, number] | null {
  let value = 0;
  for (let shift = 0; shift < 70 && offset < bytes.length; shift += 7) {
    const byte = bytes[offset++]!;
    value += (byte & 0x7f) * 2 ** shift;
    if (byte < 0x80) return [value, offset];
  }
  return null;
}

function readFields(value: unknown, wanted: readonly number[]): WireFields {
  const fields: WireFields = new Map();
  if (!(value instanceof Uint8Array)) return fields;
  let offset = 0;
  while (offset < value.length) {
    const tag = readVarint(value, offset);
    if (!tag || tag[0] < 8 || tag[0] > 0xffffffff) return new Map();
    const [key, start] = tag;
    const field = key >>> 3;
    const type = key & 7;
    if (type === 0 || type === 2) {
      const item = readVarint(value, start);
      if (!item) return new Map();
      const [numVal, next] = item;
      offset = type === 0 ? next : next + numVal;
      if (offset > value.length) return new Map();
      if (wanted.includes(field)) {
        fields.set(field, type === 0 ? numVal : value.subarray(next, offset));
      }
    } else if (type === 1 || type === 5) {
      offset = start + (type === 1 ? 8 : 4);
      if (offset > value.length) return new Map();
    } else {
      return new Map();
    }
  }
  return fields;
}

function ucount(fields: WireFields, field: number): number {
  const v = fields.get(field);
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : 0;
}

function readTimestampMs(metadata: unknown): { ms: number; key: string } | null {
  const ts = readFields(readFields(metadata, [1]).get(1), [1, 2]);
  const sec = ucount(ts, 1);
  const nanos = ucount(ts, 2);
  if (sec <= 0 || sec > 253_402_300_799 || nanos >= 1_000_000_000) return null;
  return { ms: sec * 1000 + Math.floor(nanos / 1_000_000), key: `${sec}.${nanos}` };
}

function readGeneration(blob: unknown) {
  const gen = readFields(blob, [1, 2]);
  const steps = gen.get(2);
  const firstStep = steps instanceof Uint8Array ? readVarint(steps, 0)?.[0] : steps;
  if (firstStep === undefined || !Number.isSafeInteger(firstStep)) return null;
  const res = readFields(gen.get(1), [4, 19]);
  const usage = readFields(res.get(4), [2, 3, 4, 5, 9]);
  const input = ucount(usage, 2);
  const output = ucount(usage, 3);
  const cacheWrite = ucount(usage, 4);
  const cacheRead = ucount(usage, 5);
  const reasoning = ucount(usage, 9);
  if (input + output + cacheWrite + cacheRead === 0) return null;
  const name = res.get(19);
  const decoded = name instanceof Uint8Array && name.length <= 128 ? Buffer.from(name).toString("utf8") : "";
  const model = /^[a-z0-9][a-z0-9_.:/-]*$/i.test(decoded) ? decoded : "unknown";
  return { firstStep, model, input, output, cacheWrite, cacheRead, reasoning };
}

function readSummaryMeta(
  sqlite: SqliteModule,
  root: string,
): Map<string, { cwd: string; title: string }> {
  const map = new Map<string, { cwd: string; title: string }>();
  let db;
  try {
    db = new sqlite.DatabaseSync(join(root, "conversation_summaries.db"), { readOnly: true });
    const rows = db
      .prepare("SELECT conversation_id, title, workspace_uris FROM conversation_summaries")
      .all() as { conversation_id: string; title?: string; workspace_uris?: string }[];
    for (const r of rows) {
      let cwd = "";
      try {
        const uris = JSON.parse(r.workspace_uris ?? "[]");
        if (Array.isArray(uris)) {
          for (const uri of uris) {
            if (typeof uri === "string" && uri.startsWith("file:")) {
              const p = fileURLToPath(uri);
              if (p && p !== "/") {
                cwd = p;
                break;
              }
            }
          }
        }
      } catch {
        /* ignore */
      }
      map.set(r.conversation_id, {
        cwd,
        title: typeof r.title === "string" ? r.title.slice(0, 120) : "",
      });
    }
  } catch {
    /* optional summary db */
  } finally {
    db?.close();
  }
  return map;
}

export async function scanAgy(ctx: ScanRunContext): Promise<ProviderScanResult> {
  const root = ctx.env.ANTIGRAVITY_HOME?.trim() || join(homedir(), ".gemini", "antigravity-cli");
  const dir = join(root, "conversations");
  const errors: ProviderScanResult["errors"] = [];
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    if (e.code !== "ENOENT") errors.push({ source: dir, message: e.message });
    return { provider: AGY_PROVIDER, filesScanned: 0, rowsUpserted: 0, errors };
  }

  const sqlite = loadSqlite();
  if (!sqlite) {
    errors.push({ source: dir, message: "node:sqlite unavailable (requires Node >= 22.5)" });
    return { provider: AGY_PROVIDER, filesScanned: 0, rowsUpserted: 0, errors };
  }

  const summaries = readSummaryMeta(sqlite, root);
  let scanned = 0;
  let upserted = 0;

  for (const entry of entries) {
    if (ctx.shouldStop()) break;
    const match = DB_FILE_RE.exec(entry.name);
    if (!match || !entry.isFile()) continue;
    const sid = match[1]!;
    const filePath = join(dir, entry.name);

    const info = await statDbWithWal(filePath);
    if (!info || "error" in info) continue;
    const cp = ctx.fullRescan ? null : ctx.store.getCheckpoint(filePath);
    if (cp && cp.size === info.size && cp.mtimeMs === info.mtimeMs) continue;

    let db;
    const rows: StoredCallRow[] = [];
    try {
      db = new sqlite.DatabaseSync(filePath, { readOnly: true });
      const allSteps = db
        .prepare("SELECT idx, step_type, metadata FROM steps ORDER BY idx ASC")
        .all() as { idx: number; step_type: number; metadata: unknown }[];

      const stepTimes = new Map<number, { ms: number; key: string }>();
      const prevStepTimeByIdx = new Map<number, number>();
      let prevTime = 0;
      for (const s of allSteps) {
        const ts = readTimestampMs(s.metadata);
        if (ts) {
          if (s.step_type === PLANNER_RESPONSE && prevTime > 0) {
            prevStepTimeByIdx.set(s.idx, prevTime);
          }
          stepTimes.set(s.idx, ts);
          prevTime = ts.ms;
        }
      }

      const gens = db.prepare("SELECT data FROM gen_metadata ORDER BY idx ASC").all() as {
        data: unknown;
      }[];
      const meta = summaries.get(sid);

      for (const g of gens) {
        const parsed = readGeneration(g.data);
        if (!parsed) continue;
        const created = stepTimes.get(parsed.firstStep);
        if (!created) continue;

        const prevMs = prevStepTimeByIdx.get(parsed.firstStep);
        const estLat = prevMs ? plausibleEstimatedLatencyMs(created.ms - prevMs) : null;
        const tps = computeTps(parsed.output, estLat);
        const callKey = `agy:${created.key}|${parsed.model}|${parsed.input}|${parsed.output}|${parsed.cacheRead}|${parsed.cacheWrite}`;

        rows.push({
          callKey,
          ts: created.ms,
          provider: AGY_PROVIDER,
          model: parsed.model,
          thinkingLevel: null,
          sessionId: sid,
          parentSessionId: null,
          isSubagent: false,
          cwd: meta?.cwd ?? "",
          promptPreview: meta?.title ?? "",
          input: parsed.input,
          output: parsed.output,
          cacheRead: parsed.cacheRead,
          cacheWrite: parsed.cacheWrite,
          cacheWriteLong: 0,
          reasoning: parsed.reasoning,
          reportedCostUsd: 0,
          ttftMs: estLat,
          ttfatMs: null,
          durationMs: estLat,
          toolDurationMs: null,
          toolCount: 0,
          tps,
          speedFidelity: estLat != null ? "estimated" : "none",
          compacted: false,
          sourceFile: filePath,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!/no such (?:table|column)/i.test(msg)) {
        errors.push({ source: filePath, message: msg });
      }
      continue;
    } finally {
      db?.close();
    }

    if (rows.length > 0) upserted += ctx.store.upsertCalls(rows);
    ctx.store.setCheckpoint({
      filePath,
      provider: AGY_PROVIDER,
      size: info.size,
      mtimeMs: info.mtimeMs,
      byteOffset: info.size,
      metaJson: "{}",
      lastScanAt: Date.now(),
    });
    scanned += 1;
  }

  return { provider: AGY_PROVIDER, filesScanned: scanned, rowsUpserted: upserted, errors };
}
