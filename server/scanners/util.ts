import { createReadStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import type { ScanErrorItem } from "./types";

export const MAX_FILE_BYTES = 128 * 1024 * 1024;
export const MACHINE_PROMPT_RE =
  /^(?:generate a title|summarize this conversation|<command-name>|<local-command|\[Request interrupted)/i;

export function isSubagentPath(filePath: string): boolean {
  return /(?:^|[\\/])subagents[\\/]/i.test(filePath);
}

/**
 * Combines main SQLite file stats with its `-wal` journal (if present) so WAL-mode
 * databases (e.g. OpenCode, Antigravity) are never falsely skipped while writes sit in WAL.
 */
export async function statDbWithWal(
  dbPath: string,
): Promise<{ size: number; mtimeMs: number } | { error: string } | null> {
  let mainInfo;
  try {
    mainInfo = await stat(dbPath);
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    if (e.code === "ENOENT") return null;
    return { error: e.message };
  }
  let size = mainInfo.size;
  let mtimeMs = mainInfo.mtimeMs;
  try {
    const walInfo = await stat(`${dbPath}-wal`);
    size += walInfo.size;
    if (walInfo.mtimeMs > mtimeMs) mtimeMs = walInfo.mtimeMs;
  } catch {
    /* -wal optional */
  }
  return { size, mtimeMs };
}

export function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0;
}

export function clipText(raw: unknown, max = 120): string {
  if (typeof raw !== "string") return "";
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (!cleaned) return "";
  return cleaned.length > max ? `${cleaned.slice(0, max - 1)}…` : cleaned;
}

export function extractUserText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  for (const part of content) {
    if (typeof part === "string" && part.trim()) return part;
    if (part && typeof part === "object") {
      const rec = part as Record<string, unknown>;
      if (rec.type === "text" && typeof rec.text === "string" && rec.text.trim()) {
        return rec.text;
      }
      if (rec.type === "input_text" && typeof rec.text === "string" && rec.text.trim()) {
        return rec.text;
      }
    }
  }
  return "";
}

export function cleanPromptPreview(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || MACHINE_PROMPT_RE.test(trimmed)) return "";
  return clipText(trimmed, 120);
}

export function parseTs(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v) && v > 0) {
    if (v > 1e14) return Math.floor(v / 1000); // microseconds
    return v < 1e12 ? Math.floor(v * 1000) : Math.floor(v);
  }
  if (typeof v === "string") {
    const trimmed = v.trim();
    if (/^\d+$/.test(trimmed)) return parseTs(Number(trimmed));
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : NaN;
  }
  return NaN;
}

/**
 * Clamp plausible estimated TTFT (ms) from log timestamp gaps:
 * ignore negative values or huge idle gaps (> 5 minutes).
 */
export function plausibleEstimatedLatencyMs(deltaMs: number): number | null {
  if (!Number.isFinite(deltaMs) || deltaMs < 30 || deltaMs > 300_000) return null;
  return Math.round(deltaMs);
}

export function computeTps(outputTokens: number, durationMs: number | null): number | null {
  if (!durationMs || durationMs < 150 || outputTokens <= 0) return null;
  const tps = outputTokens / (durationMs / 1000);
  if (!Number.isFinite(tps) || tps <= 0 || tps > 5000) return null;
  return Math.round(tps * 10) / 10;
}

export async function walkFiles(
  roots: readonly string[],
  predicate: (name: string) => boolean,
): Promise<{ files: string[]; errors: ScanErrorItem[] }> {
  const files: string[] = [];
  const errors: ScanErrorItem[] = [];
  const seenDirs = new Set<string>();
  const seenErrors = new Set<string>();

  async function walk(dir: string): Promise<void> {
    if (seenDirs.has(dir)) return;
    seenDirs.add(dir);
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (err) {
      const e = err as NodeJS.ErrnoException;
      if (e.code === "ENOENT" || e.code === "ENOTDIR") return;
      const key = `${dir}|${e.message}`;
      if (!seenErrors.has(key)) {
        seenErrors.add(key);
        errors.push({ source: dir, message: e.message });
      }
      return;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile() && predicate(entry.name)) {
        files.push(full);
      }
    }
  }

  for (const root of roots) {
    await walk(root);
  }
  return { files, errors };
}

export async function readNewLines(
  filePath: string,
  fromOffset: number,
  onLine: (line: string) => void,
): Promise<{ size: number; mtimeMs: number; offset: number } | { error: string } | null> {
  let info;
  try {
    info = await stat(filePath);
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    if (e.code === "ENOENT") return null;
    return { error: e.message };
  }
  if (info.size === 0) return { size: 0, mtimeMs: info.mtimeMs, offset: 0 };
  if (info.size > MAX_FILE_BYTES) {
    return { error: `Transcript exceeds ${Math.round(MAX_FILE_BYTES / 1024 / 1024)} MiB scan cap` };
  }
  const start = info.size < fromOffset ? 0 : fromOffset;
  if (start >= info.size) {
    return { size: info.size, mtimeMs: info.mtimeMs, offset: start };
  }

  return await new Promise((resolve) => {
    const stream = createReadStream(filePath, { start });
    let pending: Buffer = Buffer.alloc(0);
    let consumedBytes = 0;

    stream.on("data", (chunk: string | Buffer) => {
      const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
      const combined = pending.length > 0 ? Buffer.concat([pending, buf]) : buf;
      let lineStart = 0;
      for (let i = 0; i < combined.length; i += 1) {
        if (combined[i] === 0x0a) {
          const slice = combined.subarray(lineStart, i);
          const lineEnd = slice.length > 0 && slice[slice.length - 1] === 0x0d ? slice.length - 1 : slice.length;
          if (lineEnd > 0) {
            onLine(slice.subarray(0, lineEnd).toString("utf8"));
          }
          consumedBytes += i - lineStart + 1;
          lineStart = i + 1;
        }
      }
      pending = lineStart < combined.length ? Buffer.from(combined.subarray(lineStart)) : Buffer.alloc(0);
    });

    stream.on("error", (err) => {
      resolve({ error: err.message });
    });

    stream.on("end", () => {
      // If EOF has a trailing line without '\n', only consume it when it is complete valid JSON;
      // otherwise leave byteOffset right after the last '\n' so concurrent writers are never dropped.
      if (pending.length > 0) {
        const trailing = pending.toString("utf8").replace(/\r$/, "");
        const trimmed = trailing.trim();
        if (trimmed.length > 0) {
          let complete = false;
          try {
            JSON.parse(trimmed);
            complete = true;
          } catch {
            complete = false;
          }
          if (complete) {
            onLine(trailing);
            consumedBytes += pending.length;
          }
        } else {
          consumedBytes += pending.length;
        }
      }
      resolve({
        size: info.size,
        mtimeMs: info.mtimeMs,
        offset: Math.min(info.size, start + consumedBytes),
      });
    });
  });
}
