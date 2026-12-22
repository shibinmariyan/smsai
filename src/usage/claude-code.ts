// Claude Code's own session records, read-only (plan section 9, item 1; R7, R28).
// Format facts used (keys only, checked against real files' structure on 2026-12-15):
//   <root>/<slug>/<session-id>.jsonl                      main session
//   <root>/<slug>/<session-id>/subagents/agent-<id>.jsonl sub-agent transcripts
//   assistant lines: { type:"assistant", timestamp, sessionId?, agentId?, requestId?,
//     message:{ id, model, usage:{ input_tokens, output_tokens,
//       cache_read_input_tokens, cache_creation_input_tokens, ... } } }
// One API message is written as several lines (one per content block) that repeat the same
// message.id and usage, so lines are de-duplicated by message id. Unknown keys are ignored.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

/** Token counts in non-overlapping categories. null means unknown, never zero. */
export interface Tokens {
  input: number | null;
  output: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
}

export interface UsageRequest {
  messageId: string;
  model: string | null;
  /** ISO timestamp as written by the host, or null if absent or invalid. */
  timestamp: string | null;
  tokens: Tokens;
}

export interface AgentUsage {
  /** null for the main session. */
  agentId: string | null;
  file: string;
  models: string[];
  tokens: Tokens;
  requests: UsageRequest[];
  firstTimestamp: string | null;
  lastTimestamp: string | null;
}

export interface SessionUsage {
  sessionId: string;
  main: AgentUsage | null;
  subAgents: AgentUsage[];
  tokens: Tokens;
}

export type UsageProblemKind = "unparsed-line" | "unreadable-file" | "missing-usage";

/** Something the reader could not use. Reported, never silently skipped (R4). */
export interface UsageProblem {
  kind: UsageProblemKind;
  file: string;
  /** 1-based; 0 for whole-file problems. */
  line: number;
  detail: string;
}

export type UsageReadResult =
  | { available: true; recordsDir: string; sessions: SessionUsage[]; problems: UsageProblem[] }
  | { available: false; reason: string };

export interface ReadOptions {
  /** Folder that holds one subfolder per project. Default: ~/.claude/projects (or $CLAUDE_CONFIG_DIR/projects). */
  recordsRoot?: string;
  /** Limit to one session id. */
  sessionId?: string;
  /** OpenCode's database instead of its default (tests, unusual machines); other hosts ignore it. */
  opencodeDb?: string;
  /** Codex's home ($CODEX_HOME) instead of its default; other hosts ignore it. */
  codexHome?: string;
  /** Copilot's home ($COPILOT_HOME) instead of its default; other hosts ignore it. */
  copilotHome?: string;
}

/** The folder name Claude Code uses for a project path: every non-alphanumeric character becomes "-". */
export function projectSlug(projectDir: string): string {
  return resolve(projectDir).replace(/[^a-zA-Z0-9]/g, "-");
}

export function defaultRecordsRoot(): string {
  const base = process.env["CLAUDE_CONFIG_DIR"] || join(homedir(), ".claude");
  return join(base, "projects");
}

const NO_TOKENS: Tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

/** Sum token sets. A category unknown in any member is unknown in the sum. */
export function sumTokens(list: Tokens[]): Tokens {
  const out: Tokens = { ...NO_TOKENS };
  for (const t of list) {
    for (const k of ["input", "output", "cacheRead", "cacheWrite"] as const) {
      const a = out[k];
      const b = t[k];
      out[k] = a === null || b === null ? null : a + b;
    }
  }
  return out;
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function tokensOf(usage: Record<string, unknown>): Tokens {
  return {
    input: num(usage["input_tokens"]),
    output: num(usage["output_tokens"]),
    cacheRead: num(usage["cache_read_input_tokens"]),
    cacheWrite: num(usage["cache_creation_input_tokens"]),
  };
}

/** The same message repeated: keep the larger known value per category. */
function mergeTokens(a: Tokens, b: Tokens): Tokens {
  const pick = (x: number | null, y: number | null) => (x === null ? y : y === null ? x : Math.max(x, y));
  return {
    input: pick(a.input, b.input),
    output: pick(a.output, b.output),
    cacheRead: pick(a.cacheRead, b.cacheRead),
    cacheWrite: pick(a.cacheWrite, b.cacheWrite),
  };
}

function isoOrNull(v: unknown): string | null {
  if (typeof v !== "string") return null;
  return Number.isNaN(Date.parse(v)) ? null : v;
}

/** Parse one transcript file into requests. Problems are appended, never dropped. */
export function parseTranscript(file: string, agentId: string | null, problems: UsageProblem[]): AgentUsage {
  const byId = new Map<string, UsageRequest>();
  let text = "";
  try {
    text = readFileSync(file, "utf8");
  } catch (err) {
    problems.push({ kind: "unreadable-file", file, line: 0, detail: err instanceof Error ? err.message : String(err) });
  }
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? "";
    if (!raw.trim()) continue;
    let e: unknown;
    try {
      e = JSON.parse(raw);
    } catch (err) {
      problems.push({ kind: "unparsed-line", file, line: i + 1, detail: err instanceof Error ? err.message : String(err) });
      continue;
    }
    if (!isObject(e) || e["type"] !== "assistant" || !isObject(e["message"])) continue;
    const msg = e["message"];
    const usage = msg["usage"];
    const id = typeof msg["id"] === "string" ? msg["id"] : typeof e["uuid"] === "string" ? e["uuid"] : `${file}:${i + 1}`;
    if (!isObject(usage)) {
      problems.push({ kind: "missing-usage", file, line: i + 1, detail: "assistant message without a usage object" });
      continue;
    }
    const req: UsageRequest = {
      messageId: id,
      model: typeof msg["model"] === "string" ? msg["model"] : null,
      timestamp: isoOrNull(e["timestamp"]),
      tokens: tokensOf(usage),
    };
    const prev = byId.get(id);
    if (prev) {
      prev.tokens = mergeTokens(prev.tokens, req.tokens);
      prev.model ??= req.model;
      prev.timestamp ??= req.timestamp;
      if (req.timestamp && prev.timestamp && req.timestamp < prev.timestamp) prev.timestamp = req.timestamp;
    } else {
      byId.set(id, req);
    }
  }
  const requests = [...byId.values()];
  const stamps = requests.map((r) => r.timestamp).filter((t): t is string => t !== null).sort();
  return {
    agentId,
    file,
    models: [...new Set(requests.map((r) => r.model).filter((m): m is string => m !== null))].sort(),
    tokens: sumTokens(requests.map((r) => r.tokens)),
    requests,
    firstTimestamp: stamps[0] ?? null,
    lastTimestamp: stamps.at(-1) ?? null,
  };
}

/** Read every session of one project, read-only. */
export function readClaudeCodeUsage(projectDir: string, options: ReadOptions = {}): UsageReadResult {
  const root = options.recordsRoot ?? defaultRecordsRoot();
  const dir = join(root, projectSlug(projectDir));
  let entries: string[];
  try {
    if (!statSync(dir).isDirectory()) return { available: false, reason: `session records path is not a folder: ${dir}` };
    entries = readdirSync(dir);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return {
      available: false,
      reason: code === "ENOENT" ? `no Claude Code session records found at ${dir}` : `session records unreadable at ${dir}: ${code ?? String(err)}`,
    };
  }
  const problems: UsageProblem[] = [];
  const sessions: SessionUsage[] = [];
  const ids = new Set<string>();
  for (const name of entries) {
    if (name.endsWith(".jsonl")) ids.add(name.slice(0, -".jsonl".length));
    else if (existsSync(join(dir, name, "subagents"))) ids.add(name);
  }
  for (const sessionId of [...ids].sort()) {
    if (options.sessionId && options.sessionId !== sessionId) continue;
    const mainFile = join(dir, `${sessionId}.jsonl`);
    const main = existsSync(mainFile) ? parseTranscript(mainFile, null, problems) : null;
    const subAgents: AgentUsage[] = [];
    const subDir = join(dir, sessionId, "subagents");
    let subNames: string[] = [];
    try {
      subNames = readdirSync(subDir).filter((n) => n.endsWith(".jsonl")).sort();
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
        problems.push({ kind: "unreadable-file", file: subDir, line: 0, detail: String(err) });
      }
    }
    for (const n of subNames) {
      const agentId = n.replace(/^agent-/, "").replace(/\.jsonl$/, "");
      subAgents.push(parseTranscript(join(subDir, n), agentId, problems));
    }
    sessions.push({
      sessionId,
      main,
      subAgents,
      tokens: sumTokens([...(main ? [main.tokens] : []), ...subAgents.map((s) => s.tokens)]),
    });
  }
  if (sessions.length === 0) return { available: false, reason: `no session records in ${dir}` };
  return { available: true, recordsDir: dir, sessions, problems };
}

export interface TimeWindow {
  /** Run, stage or agent id from the runner. */
  id: string;
  /** ISO timestamps, both inclusive. */
  start: string;
  end: string;
}

export interface WindowUsage {
  id: string;
  tokens: Tokens;
  /** Tokens per model id. */
  byModel: Record<string, Tokens>;
  requestCount: number;
}

export interface Attribution {
  windows: WindowUsage[];
  /** Requests that fall in no window. */
  unattributed: { requestCount: number; tokens: Tokens };
  /** Requests with no usable timestamp; they cannot be attributed to any window. */
  untimed: { requestCount: number; tokens: Tokens };
}

/**
 * Attribute requests to time windows by the request's timestamp. Windows may nest (run > stage > agent);
 * a request counts in every window that contains it, so window totals are not additive across levels.
 * The timestamp is the host's write time for the message, so a request that straddles a boundary is
 * placed by that one instant.
 */
export function attributeUsage(result: UsageReadResult, windows: TimeWindow[]): Attribution | { available: false; reason: string } {
  if (!result.available) return { available: false, reason: result.reason };
  const bounds = windows.map((w) => ({ w, s: Date.parse(w.start), e: Date.parse(w.end) }));
  for (const b of bounds) {
    if (Number.isNaN(b.s) || Number.isNaN(b.e) || b.e < b.s) throw new Error(`invalid time window "${b.w.id}": ${b.w.start} .. ${b.w.end}`);
  }
  const acc = bounds.map(() => ({ list: [] as UsageRequest[] }));
  const unattributed: UsageRequest[] = [];
  const untimed: UsageRequest[] = [];
  for (const s of result.sessions) {
    for (const a of [...(s.main ? [s.main] : []), ...s.subAgents]) {
      for (const r of a.requests) {
        if (r.timestamp === null) {
          untimed.push(r);
          continue;
        }
        const t = Date.parse(r.timestamp);
        let hit = false;
        bounds.forEach((b, i) => {
          if (t >= b.s && t <= b.e) {
            acc[i]?.list.push(r);
            hit = true;
          }
        });
        if (!hit) unattributed.push(r);
      }
    }
  }
  return {
    windows: bounds.map((b, i) => {
      const list = acc[i]?.list ?? [];
      return { id: b.w.id, tokens: sumTokens(list.map((r) => r.tokens)), byModel: tokensByModel(list), requestCount: list.length };
    }),
    unattributed: { requestCount: unattributed.length, tokens: sumTokens(unattributed.map((r) => r.tokens)) },
    untimed: { requestCount: untimed.length, tokens: sumTokens(untimed.map((r) => r.tokens)) },
  };
}

/** Tokens per model id; requests with no model id are grouped under "unknown". */
export function tokensByModel(requests: UsageRequest[]): Record<string, Tokens> {
  const groups = new Map<string, Tokens[]>();
  for (const r of requests) {
    const k = r.model ?? "unknown";
    groups.set(k, [...(groups.get(k) ?? []), r.tokens]);
  }
  const out: Record<string, Tokens> = {};
  for (const [k, v] of [...groups].sort(([a], [b]) => a.localeCompare(b))) out[k] = sumTokens(v);
  return out;
}
