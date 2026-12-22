import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { execCommand, type PluginHandlerContext } from "@getpaseo/plugin/server";
import { z } from "zod";
import type { QuotaProviderCard, QuotaSnapshot } from "../shared/contracts";
import { formatUsageProblem, normalizePaseoUsagePayload } from "../shared/quotas";
import { loadSqlite } from "./sqlite";
import { parseTs, plausibleEstimatedLatencyMs } from "./scanners/util";

export type PaseoServerApi = PluginHandlerContext["paseo"];

export interface PaseoWorkspaceMeta {
  id: string;
  projectId: string | null;
  projectName: string;
  directory: string;
  title: string;
  branch: string | null;
  status: string;
  archivedAt: string | null;
}

export interface PaseoAgentMeta {
  id: string;
  workspaceId: string | null;
  parentAgentId: string | null;
  provider: string;
  model: string | null;
  thinkingOptionId: string | null;
  cwd: string;
  title: string;
  sessionId: string | null;
  createdAt: number;
  lastActivityAt: number;
  status: string;
}

export interface HistoricalTurnTiming {
  agentId: string;
  subagentId: string | null;
  turnId: string;
  userTs: number;
  ttftMs: number | null;
  ttfatMs: number | null;
  durationMs: number | null;
  toolDurationMs: number;
  toolCount: number;
  compacted: boolean;
  providerSwitched: boolean;
  promptPreview: string;
}

export interface PaseoTopologySnapshot {
  fetchedAt: number;
  workspacesById: Map<string, PaseoWorkspaceMeta>;
  workspacesByDir: Map<string, PaseoWorkspaceMeta>;
  agentsById: Map<string, PaseoAgentMeta>;
  agentsBySessionId: Map<string, PaseoAgentMeta>;
  historicalTimingsByAgent: Map<string, HistoricalTurnTiming[]>;
  compactionTimestampsByAgent: Map<string, number[]>;
  switchTimestampsByAgent: Map<string, number[]>;
}

interface PaseoDbCache {
  fingerprint: string;
  timingsByAgent: Map<string, HistoricalTurnTiming[]>;
  compactionsByAgent: Map<string, number[]>;
  switchesByAgent: Map<string, number[]>;
}

const TOPOLOGY_TTL_MS = 30_000;
const MAX_SDK_PAGES = 5;

export function extractInnerSessionId(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const trimmed = raw.trim();
  if (trimmed.startsWith("plugin:")) {
    try {
      const parsed = JSON.parse(trimmed.slice("plugin:".length)) as {
        data?: { sessionId?: unknown };
        sessionId?: unknown;
      };
      if (typeof parsed.data?.sessionId === "string" && parsed.data.sessionId) {
        return parsed.data.sessionId;
      }
      if (typeof parsed.sessionId === "string" && parsed.sessionId) {
        return parsed.sessionId;
      }
    } catch {
      /* fall through */
    }
  }
  return trimmed;
}

function paseoHomeDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.PASEO_HOME?.trim() || join(homedir(), ".paseo");
}

function dbFileFingerprint(dbPath: string): string {
  let sig = "";
  for (const suffix of ["", "-wal", "-shm"]) {
    const p = `${dbPath}${suffix}`;
    try {
      const st = statSync(p);
      sig += `${suffix}:${st.size}:${st.mtimeMs}|`;
    } catch {
      /* file optional */
    }
  }
  return sig;
}

const usageProblemSchema = z.looseObject({
  kind: z.string().optional(),
  detail: z.string().optional(),
  message: z.string().optional(),
  expiresAt: z.string().optional(),
  status: z.number().optional(),
  refreshedBy: z.string().optional(),
});

const usageReportReference = z.looseObject({
  id: z.string(),
  sourceId: z.string(),
  sourceLabel: z.string(),
  account: z.object({ label: z.string().optional() }).optional(),
  refresh: z.enum(["automatic", "manual"]).optional(),
});

const refreshedUsageReport = usageReportReference.extend({
  fetchedAt: z.string(),
  report: z.looseObject({
    status: z.string(),
    error: z.string().optional(),
    problem: usageProblemSchema.optional(),
  }),
});

export type UsageCliRunner = (args: string[], timeoutMs?: number) => Promise<unknown>;

function resolvePaseoCli(): string {
  const envCli = process.env.PASEO_CLI?.trim();
  if (envCli) return envCli;
  const candidates = [
    join(homedir(), ".local", "bin", "paseo"),
    "/Applications/Paseo.app/Contents/Resources/bin/paseo",
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return "paseo";
}

async function readUsageCli(args: string[], timeoutMs = 20_000): Promise<unknown> {
  const cli = resolvePaseoCli();
  try {
    const { stdout } = await execCommand(cli, ["usage", ...args], { timeout: timeoutMs });
    return JSON.parse(stdout);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new Error("Paseo CLI is unavailable on this host.");
    }
    throw new Error("Paseo CLI could not read usage reports.");
  }
}

function sortRawUsageEntries(entries: readonly unknown[]): unknown[] {
  return [...entries].sort((a, b) => {
    const ao = (a && typeof a === "object" ? a : {}) as Record<string, unknown>;
    const bo = (b && typeof b === "object" ? b : {}) as Record<string, unknown>;
    const aLabel = String(ao.sourceLabel ?? ao.sourceId ?? ao.id ?? "");
    const bLabel = String(bo.sourceLabel ?? bo.sourceId ?? bo.id ?? "");
    const labelCmp = aLabel.localeCompare(bLabel, undefined, { sensitivity: "base" });
    if (labelCmp !== 0) return labelCmp;
    const aAcc = String((ao.account as { label?: unknown } | undefined)?.label ?? "");
    const bAcc = String((bo.account as { label?: unknown } | undefined)?.label ?? "");
    const accCmp = aAcc.localeCompare(bAcc, undefined, { sensitivity: "base" });
    if (accCmp !== 0) return accCmp;
    return String(ao.id ?? "").localeCompare(String(bo.id ?? ""));
  });
}

export class PaseoBridge {
  private cached: PaseoTopologySnapshot | null = null;
  private lastBuildAt = 0;
  private inflightTopology: Promise<PaseoTopologySnapshot> | null = null;
  private inflightQuotas: Promise<QuotaSnapshot> | null = null;
  private paseoDbCache: PaseoDbCache | null = null;
  private readonly usageCli: UsageCliRunner;

  constructor(usageCli: UsageCliRunner = readUsageCli) {
    this.usageCli = usageCli;
  }

  invalidateTopology(): void {
    this.lastBuildAt = 0;
  }

  async getTopology(
    paseo: PaseoServerApi | null,
    force = false,
    env: NodeJS.ProcessEnv = process.env,
  ): Promise<PaseoTopologySnapshot> {
    const now = Date.now();
    if (!force && this.cached && now - this.lastBuildAt < TOPOLOGY_TTL_MS) {
      return this.cached;
    }
    if (!force && this.inflightTopology) {
      return this.inflightTopology;
    }
    const build = this.buildTopology(paseo, env).finally(() => {
      if (this.inflightTopology === build) this.inflightTopology = null;
    });
    this.inflightTopology = build;
    return build;
  }

  private async buildTopology(
    paseo: PaseoServerApi | null,
    env: NodeJS.ProcessEnv,
  ): Promise<PaseoTopologySnapshot> {
    const now = Date.now();
    const workspacesById = new Map<string, PaseoWorkspaceMeta>();
    const workspacesByDir = new Map<string, PaseoWorkspaceMeta>();
    const agentsById = new Map<string, PaseoAgentMeta>();
    const agentsBySessionId = new Map<string, PaseoAgentMeta>();
    const projectsById = new Map<string, { name: string; rootPath: string }>();

    const home = paseoHomeDir(env);

    // 1. Read local projects & workspaces JSON files (covers archived & active workspaces)
    this.readLocalProjects(home, projectsById);
    this.readLocalWorkspaces(home, projectsById, workspacesById, workspacesByDir);

    // 2. Overlay live Paseo SDK state when available (using verified protocol schemas + pagination)
    if (paseo) {
      try {
        const projRes = await paseo.projects.list();
        for (const p of projRes.projects ?? []) {
          const id = p.projectId;
          if (id) {
            projectsById.set(id, {
              name: p.projectDisplayName || basename(p.projectRootPath || id),
              rootPath: p.projectRootPath || "",
            });
          }
        }
      } catch {
        /* ignore */
      }

      try {
        let cursor: string | undefined;
        for (let page = 0; page < MAX_SDK_PAGES; page += 1) {
          const wsRes = await paseo.workspaces.list({
            page: { limit: 200, ...(cursor ? { cursor } : {}) },
          });
          for (const w of wsRes.entries ?? []) {
            if (!w.id) continue;
            const existing = workspacesById.get(w.id);
            const dir = w.workspaceDirectory || existing?.directory || "";
            const pid = w.projectId ?? existing?.projectId ?? null;
            const pMeta = pid ? projectsById.get(pid) : null;
            const meta: PaseoWorkspaceMeta = {
              id: w.id,
              projectId: pid,
              projectName:
                w.projectDisplayName ||
                pMeta?.name ||
                existing?.projectName ||
                (dir ? basename(dir) : "Unassigned"),
              directory: dir,
              title:
                (w.title && w.title.trim()) ||
                (w.name && w.name.trim()) ||
                existing?.title ||
                (dir ? basename(dir) : w.id),
              branch: w.branch ?? existing?.branch ?? null,
              status: w.status || existing?.status || "idle",
              archivedAt: existing?.archivedAt ?? null,
            };
            workspacesById.set(w.id, meta);
            if (dir) workspacesByDir.set(dir, meta);
          }
          const next = (wsRes.pageInfo as { nextCursor?: string | null } | undefined)?.nextCursor;
          if (!next) break;
          cursor = next;
        }
      } catch {
        /* ignore */
      }
    }

    // 3. Read persisted Paseo agent JSON files (~/.paseo/agents/*/*.json) for historical sessionId mapping
    this.readLocalAgents(home, agentsById, agentsBySessionId);

    // 4. Overlay live & archived agents from SDK (note: FetchAgentsEntry wraps snapshot in `entry.agent`)
    if (paseo) {
      try {
        let cursor: string | undefined;
        for (let page = 0; page < MAX_SDK_PAGES; page += 1) {
          const agRes = await paseo.agents.list({
            filter: { includeArchived: true },
            page: { limit: 200, ...(cursor ? { cursor } : {}) },
          });
          for (const entry of agRes.entries ?? []) {
            const a = entry.agent;
            if (!a?.id) continue;
            const existing = agentsById.get(a.id);
            const rt = a.runtimeInfo;
            const sid =
              extractInnerSessionId(rt?.sessionId) ??
              extractInnerSessionId(a.persistence?.sessionId) ??
              existing?.sessionId ??
              null;
            const labelParent =
              a.labels?.["paseo.parentAgentId"] ?? a.labels?.parentAgentId ?? null;
            const meta: PaseoAgentMeta = {
              id: a.id,
              workspaceId: a.workspaceId ?? existing?.workspaceId ?? null,
              parentAgentId: existing?.parentAgentId ?? labelParent ?? null,
              provider: a.provider || existing?.provider || "unknown",
              model: a.model || rt?.model || existing?.model || null,
              thinkingOptionId:
                a.effectiveThinkingOptionId ??
                a.thinkingOptionId ??
                rt?.thinkingOptionId ??
                existing?.thinkingOptionId ??
                null,
              cwd: a.cwd || existing?.cwd || "",
              title: (a.title && a.title.trim()) || existing?.title || a.id.slice(0, 8),
              sessionId: sid,
              createdAt: parseTs(a.createdAt) || existing?.createdAt || 0,
              lastActivityAt:
                parseTs(a.lastUserMessageAt ?? a.updatedAt) || existing?.lastActivityAt || 0,
              status: a.status || existing?.status || "idle",
            };
            agentsById.set(a.id, meta);
            if (sid) agentsBySessionId.set(sid, meta);
          }
          const next = (agRes.pageInfo as { nextCursor?: string | null } | undefined)?.nextCursor;
          if (!next) break;
          cursor = next;
        }
      } catch {
        /* ignore */
      }
    }

    // 5. Read historical turn timings, compactions, and provider switches from ~/.paseo/paseo.db
    // Cached by combined paseo.db + -wal + -shm fingerprint so unchanged DBs cost 0ms!
    const { timingsByAgent, compactionsByAgent, switchesByAgent } = this.readPaseoDbTimings(home);

    const snap: PaseoTopologySnapshot = {
      fetchedAt: now,
      workspacesById,
      workspacesByDir,
      agentsById,
      agentsBySessionId,
      historicalTimingsByAgent: timingsByAgent,
      compactionTimestampsByAgent: compactionsByAgent,
      switchTimestampsByAgent: switchesByAgent,
    };
    this.cached = snap;
    this.lastBuildAt = now;
    return snap;
  }

  async readQuotaSnapshot(paseo: PaseoServerApi | null): Promise<QuotaSnapshot> {
    if (this.inflightQuotas) return this.inflightQuotas;
    const req = this.fetchQuotaSnapshot(paseo).finally(() => {
      if (this.inflightQuotas === req) this.inflightQuotas = null;
    });
    this.inflightQuotas = req;
    return req;
  }

  private async fetchQuotaSnapshot(paseo: PaseoServerApi | null): Promise<QuotaSnapshot> {
    const empty: QuotaSnapshot = { fetchedAt: new Date().toISOString(), providers: [] };

    // Prefer `paseo usage ls --json` (without --refresh): reads daemon cache via modern
    // `usage.list_reports` so manual sources in `not_fetched` state (e.g. Antigravity)
    // and opaque report IDs are preserved without triggering live refreshes.
    try {
      const options = ["--home", paseoHomeDir(), "--json"];
      const raw = await this.usageCli(["ls", ...options], 20_000);
      if (Array.isArray(raw)) {
        return normalizePaseoUsagePayload(sortRawUsageEntries(raw));
      }
    } catch {
      /* fall back to legacy SDK below */
    }

    if (!paseo) return empty;
    try {
      const res = await paseo.providers.listUsage();
      return normalizePaseoUsagePayload(res);
    } catch {
      return empty;
    }
  }

  async refreshProviderQuota(input: {
    reportId?: string;
    providerId: string;
    displayName: string;
  }): Promise<QuotaProviderCard> {
    const { providerId, displayName } = input;
    const options = ["--home", paseoHomeDir(), "--json"];
    let targetId = input.reportId?.trim() || "";

    if (!targetId) {
      // Legacy fallback when the card originated from `providers.listUsage()` without a report ID.
      const reports = z.array(usageReportReference).parse(await this.usageCli(["ls", ...options], 20_000));
      const sameProvider = reports.filter((r) => r.sourceId === providerId);
      let matches = sameProvider.filter(({ sourceLabel, account }) => {
        const label = account?.label;
        const formatted = label ? `${sourceLabel} (${label})` : sourceLabel;
        return formatted === displayName || sourceLabel === displayName;
      });
      if (matches.length === 0 && sameProvider.length === 1) {
        matches = sameProvider;
      }
      if (matches.length !== 1) {
        throw new Error(
          "Unable to identify this account's usage report. Reload the quota list and try again.",
        );
      }
      targetId = matches[0]!.id;
    }

    const refreshed = refreshedUsageReport.parse(
      await this.usageCli(["inspect", ...options, "--refresh", "--", targetId], 30_000),
    );
    if (refreshed.id !== targetId || refreshed.sourceId !== providerId) {
      throw new Error("Paseo returned a different account's usage report.");
    }
    if (refreshed.report.status !== "available") {
      throw new Error(
        refreshed.report.error ||
          formatUsageProblem(refreshed.report.problem) ||
          "Paseo did not return fresh quotas.",
      );
    }

    const {
      providers: [provider],
    } = normalizePaseoUsagePayload([refreshed]);
    return provider!;
  }

  private readLocalProjects(
    home: string,
    projectsById: Map<string, { name: string; rootPath: string }>,
  ): void {
    const file = join(home, "projects", "projects.json");
    if (!existsSync(file)) return;
    try {
      const doc = JSON.parse(readFileSync(file, "utf8")) as unknown;
      const list = Array.isArray(doc)
        ? doc
        : doc && typeof doc === "object"
          ? Object.values((doc as Record<string, unknown>).projects ?? doc)
          : [];
      for (const item of list) {
        if (!item || typeof item !== "object") continue;
        const r = item as Record<string, unknown>;
        const id = typeof r.id === "string" ? r.id : "";
        if (!id) continue;
        const rootPath = typeof r.rootPath === "string" ? r.rootPath : "";
        const name =
          (typeof r.displayName === "string" && r.displayName) ||
          (typeof r.name === "string" && r.name) ||
          (rootPath ? basename(rootPath) : id);
        projectsById.set(id, { name, rootPath });
      }
    } catch {
      /* ignore */
    }
  }

  private readLocalWorkspaces(
    home: string,
    projectsById: Map<string, { name: string; rootPath: string }>,
    byId: Map<string, PaseoWorkspaceMeta>,
    byDir: Map<string, PaseoWorkspaceMeta>,
  ): void {
    for (const fname of ["workspaces.v2.json", "workspaces.json"]) {
      const file = join(home, "projects", fname);
      if (!existsSync(file)) continue;
      try {
        const doc = JSON.parse(readFileSync(file, "utf8")) as unknown;
        const list = Array.isArray(doc)
          ? doc
          : doc && typeof doc === "object"
            ? Array.isArray((doc as Record<string, unknown>).workspaces)
              ? ((doc as Record<string, unknown>).workspaces as unknown[])
              : Object.values((doc as Record<string, unknown>).workspaces ?? doc)
            : [];
        for (const item of list) {
          if (!item || typeof item !== "object") continue;
          const w = item as Record<string, unknown>;
          const id = typeof w.id === "string" ? w.id : "";
          if (!id || byId.has(id)) continue;
          const dir =
            typeof w.workspaceDirectory === "string"
              ? w.workspaceDirectory
              : typeof w.directory === "string"
                ? w.directory
                : typeof w.cwd === "string"
                  ? w.cwd
                  : "";
          const pid = typeof w.projectId === "string" ? w.projectId : null;
          const pMeta = pid ? projectsById.get(pid) : null;
          const meta: PaseoWorkspaceMeta = {
            id,
            projectId: pid,
            projectName: pMeta?.name || (dir ? basename(dir) : "Unassigned"),
            directory: dir,
            title:
              (typeof w.title === "string" && w.title.trim()) ||
              (typeof w.name === "string" && w.name.trim()) ||
              (dir ? basename(dir) : id),
            branch: typeof w.branch === "string" ? w.branch : null,
            status: typeof w.archivedAt === "string" && w.archivedAt ? "archived" : "idle",
            archivedAt: typeof w.archivedAt === "string" ? w.archivedAt : null,
          };
          byId.set(id, meta);
          if (dir && !byDir.has(dir)) byDir.set(dir, meta);
        }
      } catch {
        /* ignore */
      }
    }
  }

  private readLocalAgents(
    home: string,
    byId: Map<string, PaseoAgentMeta>,
    bySessionId: Map<string, PaseoAgentMeta>,
  ): void {
    const root = join(home, "agents");
    if (!existsSync(root)) return;
    let dirs;
    try {
      dirs = readdirSync(root, { withFileTypes: true });
    } catch {
      return;
    }
    for (const d of dirs) {
      if (!d.isDirectory()) continue;
      const sub = join(root, d.name);
      let files;
      try {
        files = readdirSync(sub, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const f of files) {
        if (!f.isFile() || !f.name.endsWith(".json")) continue;
        try {
          const a = JSON.parse(readFileSync(join(sub, f.name), "utf8")) as Record<string, unknown>;
          const id = typeof a.id === "string" ? a.id : "";
          if (!id) continue;
          const rt = (a.runtimeInfo && typeof a.runtimeInfo === "object"
            ? a.runtimeInfo
            : {}) as Record<string, unknown>;
          const pers = (a.persistence && typeof a.persistence === "object"
            ? a.persistence
            : {}) as Record<string, unknown>;
          const cfg = (a.config && typeof a.config === "object"
            ? a.config
            : {}) as Record<string, unknown>;

          const sid =
            extractInnerSessionId(rt.sessionId) ??
            extractInnerSessionId(pers.sessionId) ??
            null;
          const meta: PaseoAgentMeta = {
            id,
            workspaceId: typeof a.workspaceId === "string" ? a.workspaceId : null,
            parentAgentId: typeof a.parentAgentId === "string" ? a.parentAgentId : null,
            provider: String(a.provider ?? rt.provider ?? "unknown"),
            model:
              (typeof rt.model === "string" && rt.model) ||
              (typeof cfg.model === "string" && cfg.model) ||
              null,
            thinkingOptionId:
              (typeof rt.thinkingOptionId === "string" && rt.thinkingOptionId) ||
              (typeof cfg.thinkingOptionId === "string" && cfg.thinkingOptionId) ||
              null,
            cwd: String(a.cwd ?? ""),
            title: (typeof a.title === "string" && a.title.trim()) || id.slice(0, 8),
            sessionId: sid,
            createdAt: parseTs(a.createdAt) || 0,
            lastActivityAt: parseTs(a.lastActivityAt ?? a.updatedAt) || 0,
            status: String(a.lastStatus ?? a.status ?? "idle"),
          };
          byId.set(id, meta);
          if (sid) bySessionId.set(sid, meta);
        } catch {
          /* skip malformed */
        }
      }
    }
  }

  private readPaseoDbTimings(home: string): {
    timingsByAgent: Map<string, HistoricalTurnTiming[]>;
    compactionsByAgent: Map<string, number[]>;
    switchesByAgent: Map<string, number[]>;
  } {
    const dbPath = join(home, "paseo.db");
    const sqlite = loadSqlite();
    if (!sqlite || !existsSync(dbPath)) {
      return {
        timingsByAgent: new Map(),
        compactionsByAgent: new Map(),
        switchesByAgent: new Map(),
      };
    }

    const fp = dbFileFingerprint(dbPath);
    if (this.paseoDbCache && this.paseoDbCache.fingerprint === fp) {
      return {
        timingsByAgent: this.paseoDbCache.timingsByAgent,
        compactionsByAgent: this.paseoDbCache.compactionsByAgent,
        switchesByAgent: this.paseoDbCache.switchesByAgent,
      };
    }

    const timingsByAgent = new Map<string, HistoricalTurnTiming[]>();
    const compactionsByAgent = new Map<string, number[]>();
    const switchesByAgent = new Map<string, number[]>();

    let db;
    try {
      db = new sqlite.DatabaseSync(dbPath, { readOnly: true });
      const rows = db
        .prepare(
          `SELECT ts.agent_id, ts.subagent_id, tr.turn_id, tr.item_type, tr.row
           FROM timeline_rows tr
           JOIN timeline_scopes ts ON ts.id = tr.scope_id
           WHERE tr.retired_by IS NULL
             AND tr.item_type IN ('user_message', 'reasoning', 'assistant_message', 'tool_call', 'compaction', 'provider_switch')
           ORDER BY ts.id ASC, tr.seq_start ASC`,
        )
        .all() as {
          agent_id: string;
          subagent_id: string | null;
          turn_id: string | null;
          item_type: string;
          row: string;
        }[];

      const turns = new Map<
        string,
        {
          agentId: string;
          subagentId: string | null;
          turnId: string;
          userTs: number;
          firstTokenTs: number;
          firstAnswerTs: number;
          lastTs: number;
          toolCount: number;
          compacted: boolean;
          providerSwitched: boolean;
          promptPreview: string;
        }
      >();

      for (const r of rows) {
        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(r.row) as Record<string, unknown>;
        } catch {
          continue;
        }
        const ts = parseTs(parsed.timestamp);
        if (!Number.isFinite(ts)) continue;

        if (r.item_type === "compaction") {
          const list = compactionsByAgent.get(r.agent_id) ?? [];
          list.push(ts);
          compactionsByAgent.set(r.agent_id, list);
        }
        if (r.item_type === "provider_switch") {
          const list = switchesByAgent.get(r.agent_id) ?? [];
          list.push(ts);
          switchesByAgent.set(r.agent_id, list);
        }

        if (!r.turn_id) continue;
        const tkey = `${r.agent_id}|${r.subagent_id ?? ""}|${r.turn_id}`;
        let acc = turns.get(tkey);
        if (!acc) {
          acc = {
            agentId: r.agent_id,
            subagentId: r.subagent_id,
            turnId: r.turn_id,
            userTs: 0,
            firstTokenTs: 0,
            firstAnswerTs: 0,
            lastTs: ts,
            toolCount: 0,
            compacted: false,
            providerSwitched: false,
            promptPreview: "",
          };
          turns.set(tkey, acc);
        }
        if (ts > acc.lastTs) acc.lastTs = ts;

        if (r.item_type === "user_message") {
          if (acc.userTs === 0) acc.userTs = ts;
          const item = parsed.item as Record<string, unknown> | undefined;
          if (!acc.promptPreview && typeof item?.text === "string") {
            acc.promptPreview = item.text.replace(/\s+/g, " ").trim().slice(0, 120);
          }
        } else if (r.item_type === "reasoning") {
          if (acc.firstTokenTs === 0 && acc.userTs > 0 && ts >= acc.userTs) acc.firstTokenTs = ts;
        } else if (r.item_type === "assistant_message") {
          if (acc.firstTokenTs === 0 && acc.userTs > 0 && ts >= acc.userTs) acc.firstTokenTs = ts;
          if (acc.firstAnswerTs === 0 && acc.userTs > 0 && ts >= acc.userTs) acc.firstAnswerTs = ts;
        } else if (r.item_type === "tool_call") {
          acc.toolCount += 1;
          if (acc.firstTokenTs === 0 && acc.userTs > 0 && ts >= acc.userTs) acc.firstTokenTs = ts;
        } else if (r.item_type === "compaction") {
          acc.compacted = true;
        } else if (r.item_type === "provider_switch") {
          acc.providerSwitched = true;
        }
      }

      for (const acc of turns.values()) {
        if (acc.userTs <= 0) continue;
        const ttft =
          acc.firstTokenTs > acc.userTs
            ? plausibleEstimatedLatencyMs(acc.firstTokenTs - acc.userTs)
            : null;
        const ttfat =
          acc.firstAnswerTs > acc.userTs
            ? plausibleEstimatedLatencyMs(acc.firstAnswerTs - acc.userTs)
            : null;
        const dur = acc.lastTs > acc.userTs ? acc.lastTs - acc.userTs : null;
        const list = timingsByAgent.get(acc.agentId) ?? [];
        list.push({
          agentId: acc.agentId,
          subagentId: acc.subagentId,
          turnId: acc.turnId,
          userTs: acc.userTs,
          ttftMs: ttft,
          ttfatMs: ttfat,
          durationMs: dur,
          toolDurationMs: 0,
          toolCount: acc.toolCount,
          compacted: acc.compacted,
          providerSwitched: acc.providerSwitched,
          promptPreview: acc.promptPreview,
        });
        timingsByAgent.set(acc.agentId, list);
      }

      this.paseoDbCache = {
        fingerprint: fp,
        timingsByAgent,
        compactionsByAgent,
        switchesByAgent,
      };
    } catch {
      /* paseo.db unavailable or locked */
    } finally {
      db?.close();
    }

    return { timingsByAgent, compactionsByAgent, switchesByAgent };
  }
}
