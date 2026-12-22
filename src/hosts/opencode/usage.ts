// OpenCode's own usage records, read-only (M4 item 4; M0 H-28 on OpenCode 1.18.34). Format facts used (schema and key
// names checked on a real database, 2026-12-22):
//   $XDG_DATA_HOME/opencode/opencode.db (default ~/.local/share/opencode/opencode.db), SQLite:
//   session(id, parent_id, directory, agent, time_created, ...)  a sub-agent's session has parent_id = its caller's
//   message(id, session_id, time_created, data)  data is JSON: { role, modelID, agent, time:{created},
//     tokens:{ input, output, reasoning, cache:{ read, write } } } on assistant messages
// Mapped to the common shape: output = output + reasoning (both billed as output); input excludes cache reads, as
// OpenCode reports them apart. Unknown keys are ignored; a message without tokens is reported, never counted as zero.
import { existsSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { sumTokens, type AgentUsage, type SessionUsage, type Tokens, type UsageProblem, type UsageReadResult, type UsageRequest } from "../../usage/claude-code.ts";

export function defaultOpenCodeDb(env: NodeJS.ProcessEnv = process.env): string {
  return join(env["XDG_DATA_HOME"] ? resolve(env["XDG_DATA_HOME"]) : join(homedir(), ".local", "share"), "opencode", "opencode.db");
}

interface SessionRow { id: string; parent_id: string | null; agent: string | null }
interface MessageRow { id: string; session_id: string; time_created: number; data: string }

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Usage of the sessions OpenCode ran in `projectDir`. `dbPath` defaults to OpenCode's own database. */
export function readOpenCodeUsage(projectDir: string, options: { dbPath?: string; sessionId?: string } = {}): UsageReadResult {
  const db = options.dbPath ?? defaultOpenCodeDb();
  if (!existsSync(db)) return { available: false, reason: `no OpenCode database at ${db}` };
  // Loaded here, not at the top: on Node 22 the module prints an experimental warning, which no other command should show.
  const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
  let conn: InstanceType<typeof DatabaseSync>;
  try {
    conn = new DatabaseSync(db, { readOnly: true });
  } catch (e) {
    return { available: false, reason: `OpenCode database unreadable at ${db}: ${(e as Error).message}` };
  }
  const problems: UsageProblem[] = [];
  try {
    let dir = resolve(projectDir);
    try { dir = realpathSync(dir); } catch { /* the path as given */ }
    const all = conn.prepare("select id, parent_id, agent, directory from session where directory = ? or directory = ?").all(dir, resolve(projectDir)) as unknown as Array<SessionRow & { directory: string }>;
    // Sub-agent sessions may record the caller's folder or not; take every descendant of a project session.
    const byId = new Map(all.map((s) => [s.id, s] as const));
    let added = true;
    while (added) {
      added = false;
      const ids = [...byId.keys()];
      if (ids.length === 0) break;
      const kids = conn.prepare(`select id, parent_id, agent, directory from session where parent_id in (${ids.map(() => "?").join(",")})`).all(...ids) as unknown as Array<SessionRow & { directory: string }>;
      for (const k of kids) if (!byId.has(k.id)) { byId.set(k.id, k); added = true; }
    }
    const rootOf = (s: SessionRow): string => {
      let cur = s;
      for (let i = 0; i < 50 && cur.parent_id && byId.has(cur.parent_id); i++) cur = byId.get(cur.parent_id)!;
      return cur.id;
    };
    const usageOf = (s: SessionRow): AgentUsage => {
      const rows = conn.prepare("select id, session_id, time_created, data from message where session_id = ? order by time_created").all(s.id) as unknown as MessageRow[];
      const requests: UsageRequest[] = [];
      const models = new Set<string>();
      for (const r of rows) {
        let d: Record<string, unknown>;
        try { d = JSON.parse(r.data) as Record<string, unknown>; } catch { problems.push({ kind: "unparsed-line", file: `${db}#message/${r.id}`, line: 0, detail: "message data is not JSON" }); continue; }
        if (d["role"] !== "assistant") continue;
        const t = d["tokens"] as Record<string, unknown> | undefined;
        if (!t || typeof t !== "object") { problems.push({ kind: "missing-usage", file: `${db}#message/${r.id}`, line: 0, detail: "assistant message without tokens" }); continue; }
        const cache = (t["cache"] ?? {}) as Record<string, unknown>;
        const out = num(t["output"]);
        const reasoning = num(t["reasoning"]) ?? 0;
        const tokens: Tokens = { input: num(t["input"]), output: out === null ? null : out + reasoning, cacheRead: num(cache["read"]), cacheWrite: num(cache["write"]) };
        const model = typeof d["modelID"] === "string" ? (d["modelID"] as string) : null;
        if (model) models.add(model);
        const created = num((d["time"] as Record<string, unknown> | undefined)?.["created"]) ?? r.time_created;
        requests.push({ messageId: r.id, model, timestamp: Number.isFinite(created) ? new Date(created).toISOString() : null, tokens });
      }
      const stamps = requests.map((q) => q.timestamp).filter((x): x is string => x !== null).sort();
      return { agentId: s.parent_id ? (s.agent ?? s.id) : null, file: `${db}#session/${s.id}`, models: [...models], tokens: sumTokens(requests.map((q) => q.tokens)), requests, firstTimestamp: stamps[0] ?? null, lastTimestamp: stamps.at(-1) ?? null };
    };
    const groups = new Map<string, SessionRow[]>();
    for (const s of byId.values()) (groups.get(rootOf(s)) ?? groups.set(rootOf(s), []).get(rootOf(s))!).push(s);
    const sessions: SessionUsage[] = [];
    for (const [rootId, list] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
      if (options.sessionId && options.sessionId !== rootId) continue;
      const rootRow = byId.get(rootId)!;
      const main = rootRow.parent_id === null || !byId.has(rootRow.parent_id) ? usageOf({ ...rootRow, parent_id: null }) : null;
      const subAgents = list.filter((s) => s.id !== rootId).map(usageOf);
      sessions.push({ sessionId: rootId, main, subAgents, tokens: sumTokens([...(main ? [main.tokens] : []), ...subAgents.map((a) => a.tokens)]) });
    }
    if (sessions.length === 0) return { available: false, reason: `no OpenCode sessions for ${dir} in ${db}` };
    return { available: true, recordsDir: db, sessions, problems };
  } finally {
    conn.close();
  }
}
