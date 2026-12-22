// Codex's own usage records, read-only (M4 item 6; M0 H-28 and H-29 on Codex 0.175). Format facts used (checked on
// the session files of the M0 runs, 2026-12-17 and 2026-12-22):
//   $CODEX_HOME/sessions/YYYY/MM/DD/rollout-*.jsonl (CODEX_HOME default ~/.codex), one JSON record per line;
//   the first line is `session_meta` with payload { id, session_id, cwd, parent_thread_id?, agent_role? }: a sub-agent's
//     file has its own `id`, the root's `session_id` and `parent_thread_id`; it may repeat the parent's records after it;
//   `token_usage_record` lines: payload { thread_id, model, usage: { input_tokens, cached_input_tokens,
//     cache_write_input_tokens, output_tokens, reasoning_output_tokens } }, one per model response.
// Mapped to the common shape: input excludes cached input (OpenAI counts cached input inside input_tokens); output is
// output_tokens, which already includes reasoning. Records of another thread (a fork's copied history) are skipped.
import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { sumTokens, type AgentUsage, type SessionUsage, type UsageProblem, type UsageReadResult, type UsageRequest } from "../../usage/claude-code.ts";

export function defaultCodexHome(env: NodeJS.ProcessEnv = process.env): string {
  return env["CODEX_HOME"] ? resolve(env["CODEX_HOME"]) : join(homedir(), ".codex");
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function rollouts(dir: string, out: string[] = []): string[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return out;
  }
  for (const n of names.sort()) {
    const p = join(dir, n);
    let st;
    try { st = statSync(p); } catch { continue; }
    if (st.isDirectory()) rollouts(p, out);
    else if (/^rollout-.*\.jsonl$/.test(n)) out.push(p);
  }
  return out;
}

/** The first line of a file without reading all of it (the meta line carries the instructions and can be long). */
function firstLine(file: string, max = 8 * 1024 * 1024): string | null {
  const fd = openSync(file, "r");
  try {
    const chunks: Buffer[] = [];
    let total = 0;
    const buf = Buffer.alloc(64 * 1024);
    while (total < max) {
      const n = readSync(fd, buf, 0, buf.length, total);
      if (n <= 0) break;
      const nl = buf.subarray(0, n).indexOf(10);
      if (nl >= 0) { chunks.push(Buffer.from(buf.subarray(0, nl))); return Buffer.concat(chunks).toString("utf8"); }
      chunks.push(Buffer.from(buf.subarray(0, n)));
      total += n;
    }
    return total > 0 && total < max ? Buffer.concat(chunks).toString("utf8") : null;
  } finally {
    closeSync(fd);
  }
}

interface Meta { id: string; sessionId: string; parent: string | null; role: string | null; cwd: string }

export function readCodexUsage(projectDir: string, options: { codexHome?: string; sessionId?: string } = {}): UsageReadResult {
  const home = options.codexHome ?? defaultCodexHome();
  const root = join(home, "sessions");
  if (!existsSync(root)) return { available: false, reason: `no Codex session records in ${root}` };
  let dir = resolve(projectDir);
  try { dir = realpathSync(dir); } catch { /* the path as given */ }
  const problems: UsageProblem[] = [];
  const metas: Array<{ file: string; meta: Meta }> = [];
  for (const file of rollouts(root)) {
    let line: string | null;
    try { line = firstLine(file); } catch (e) { problems.push({ kind: "unreadable-file", file, line: 0, detail: (e as Error).message }); continue; }
    if (!line) continue;
    let rec: { type?: string; payload?: Record<string, unknown> };
    try { rec = JSON.parse(line) as typeof rec; } catch { problems.push({ kind: "unparsed-line", file, line: 1, detail: "first line is not JSON" }); continue; }
    const p = rec.payload;
    if (rec.type !== "session_meta" || !p || typeof p["id"] !== "string") continue;
    if (p["cwd"] !== dir && p["cwd"] !== resolve(projectDir)) continue;
    metas.push({ file, meta: { id: p["id"] as string, sessionId: typeof p["session_id"] === "string" ? (p["session_id"] as string) : (p["id"] as string), parent: typeof p["parent_thread_id"] === "string" ? (p["parent_thread_id"] as string) : null, role: typeof p["agent_role"] === "string" ? (p["agent_role"] as string) : null, cwd: p["cwd"] as string } });
  }
  const usageOf = ({ file, meta }: { file: string; meta: Meta }): AgentUsage => {
    const requests: UsageRequest[] = [];
    const models = new Set<string>();
    const lines = readFileSync(file, "utf8").split("\n");
    lines.forEach((text, i) => {
      if (!text.includes('"token_usage_record"')) return;
      let rec: { type?: string; timestamp?: string; payload?: Record<string, unknown> };
      try { rec = JSON.parse(text) as typeof rec; } catch { problems.push({ kind: "unparsed-line", file, line: i + 1, detail: "not JSON" }); return; }
      if (rec.type !== "token_usage_record" || !rec.payload) return;
      if (rec.payload["thread_id"] !== meta.id) return; // a fork's copy of its parent's records
      const u = rec.payload["usage"] as Record<string, unknown> | undefined;
      if (!u || typeof u !== "object") { problems.push({ kind: "missing-usage", file, line: i + 1, detail: "token_usage_record without usage" }); return; }
      const input = num(u["input_tokens"]);
      const cached = num(u["cached_input_tokens"]) ?? 0;
      const model = typeof rec.payload["model"] === "string" ? (rec.payload["model"] as string) : null;
      if (model) models.add(model);
      requests.push({ messageId: typeof rec.payload["response_id"] === "string" ? (rec.payload["response_id"] as string) : `${file}:${i + 1}`, model, timestamp: typeof rec.timestamp === "string" ? rec.timestamp : null, tokens: { input: input === null ? null : input - cached, output: num(u["output_tokens"]), cacheRead: cached, cacheWrite: num(u["cache_write_input_tokens"]) } });
    });
    const stamps = requests.map((q) => q.timestamp).filter((x): x is string => x !== null).sort();
    return { agentId: meta.parent ? (meta.role ?? meta.id) : null, file, models: [...models], tokens: sumTokens(requests.map((q) => q.tokens)), requests, firstTimestamp: stamps[0] ?? null, lastTimestamp: stamps.at(-1) ?? null };
  };
  const groups = new Map<string, Array<{ file: string; meta: Meta }>>();
  for (const m of metas) (groups.get(m.meta.sessionId) ?? groups.set(m.meta.sessionId, []).get(m.meta.sessionId)!).push(m);
  const sessions: SessionUsage[] = [];
  for (const [sid, list] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    if (options.sessionId && options.sessionId !== sid) continue;
    const mainFile = list.find((m) => m.meta.id === sid && !m.meta.parent);
    const main = mainFile ? usageOf(mainFile) : null;
    const subAgents = list.filter((m) => m !== mainFile).map(usageOf);
    sessions.push({ sessionId: sid, main, subAgents, tokens: sumTokens([...(main ? [main.tokens] : []), ...subAgents.map((a) => a.tokens)]) });
  }
  if (sessions.length === 0) return { available: false, reason: `no Codex sessions for ${dir} in ${root}` };
  return { available: true, recordsDir: root, sessions, problems };
}
