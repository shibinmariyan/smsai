// GitHub Copilot CLI's own usage records, read-only (M4 item 7; M0 H-28 on Copilot 1.0.124). Format facts used (checked
// on the session files of the M0 runs, 2026-12-22):
//   $COPILOT_HOME/session-state/<session id>/events.jsonl (COPILOT_HOME default ~/.copilot), one event per line;
//   `session.start`: data { sessionId, context: { cwd } };
//   `subagent.started`: agentId (top level), data { agentName };
//   `session.usage_record`: agentId on a sub-agent's call; data.usage { model, inputTokens, outputTokens,
//     cacheReadTokens, cacheWriteTokens } where inputTokens INCLUDES the cache reads and writes (15628 = 3 + 9485 +
//     6140 against copilotUsage.tokenDetails) and outputTokens includes reasoning.
// M0 recorded H-28 as "partial" from `session.usage_checkpoint`; `session.usage_record` has the full counts.
// Mapped to the common shape: input = inputTokens - cacheReadTokens - cacheWriteTokens.
import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { sumTokens, type AgentUsage, type SessionUsage, type UsageProblem, type UsageReadResult, type UsageRequest } from "../../usage/claude-code.ts";

export function defaultCopilotHome(env: NodeJS.ProcessEnv = process.env): string {
  return env["COPILOT_HOME"] ? resolve(env["COPILOT_HOME"]) : join(homedir(), ".copilot");
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function readCopilotUsage(projectDir: string, options: { copilotHome?: string; sessionId?: string } = {}): UsageReadResult {
  const root = join(options.copilotHome ?? defaultCopilotHome(), "session-state");
  if (!existsSync(root)) return { available: false, reason: `no Copilot session records in ${root}` };
  let dir = resolve(projectDir);
  try { dir = realpathSync(dir); } catch { /* as given */ }
  const problems: UsageProblem[] = [];
  const sessions: SessionUsage[] = [];
  for (const id of readdirSync(root).sort()) {
    if (options.sessionId && options.sessionId !== id) continue;
    const file = join(root, id, "events.jsonl");
    if (!existsSync(file)) continue;
    let text: string;
    try { text = readFileSync(file, "utf8"); } catch (e) { problems.push({ kind: "unreadable-file", file, line: 0, detail: (e as Error).message }); continue; }
    const lines = text.split("\n");
    let cwd: string | null = null;
    const names = new Map<string, string>();
    const byAgent = new Map<string | null, UsageRequest[]>();
    const models = new Map<string | null, Set<string>>();
    lines.forEach((l, i) => {
      if (!l.trim()) return;
      let e: { type?: string; agentId?: string; timestamp?: string; id?: string; data?: Record<string, any> };
      try { e = JSON.parse(l) as typeof e; } catch { problems.push({ kind: "unparsed-line", file, line: i + 1, detail: "not JSON" }); return; }
      if (e.type === "session.start" && typeof e.data?.["context"]?.["cwd"] === "string") cwd = e.data["context"]["cwd"] as string;
      else if (e.type === "subagent.started" && e.agentId && typeof e.data?.["agentName"] === "string") names.set(e.agentId, e.data["agentName"] as string);
      else if (e.type === "session.usage_record") {
        const u = e.data?.["usage"] as Record<string, unknown> | undefined;
        if (!u) { problems.push({ kind: "missing-usage", file, line: i + 1, detail: "usage_record without usage" }); return; }
        const input = num(u["inputTokens"]);
        const cr = num(u["cacheReadTokens"]) ?? 0;
        const cw = num(u["cacheWriteTokens"]) ?? 0;
        const agent = e.agentId ?? null;
        const model = typeof u["model"] === "string" ? (u["model"] as string) : null;
        if (model) (models.get(agent) ?? models.set(agent, new Set()).get(agent)!).add(model);
        (byAgent.get(agent) ?? byAgent.set(agent, []).get(agent)!).push({ messageId: e.id ?? `${file}:${i + 1}`, model, timestamp: typeof e.timestamp === "string" ? e.timestamp : null, tokens: { input: input === null ? null : Math.max(0, input - cr - cw), output: num(u["outputTokens"]), cacheRead: cr, cacheWrite: cw } });
      }
    });
    if (cwd !== dir && cwd !== resolve(projectDir)) continue;
    const agentOf = (agent: string | null): AgentUsage => {
      const requests = byAgent.get(agent) ?? [];
      const stamps = requests.map((q) => q.timestamp).filter((x): x is string => x !== null).sort();
      return { agentId: agent === null ? null : (names.get(agent) ?? agent), file, models: [...(models.get(agent) ?? [])], tokens: sumTokens(requests.map((q) => q.tokens)), requests, firstTimestamp: stamps[0] ?? null, lastTimestamp: stamps.at(-1) ?? null };
    };
    const main = agentOf(null);
    const subAgents = [...byAgent.keys()].filter((a): a is string => a !== null).sort().map(agentOf);
    sessions.push({ sessionId: id, main, subAgents, tokens: sumTokens([main.tokens, ...subAgents.map((a) => a.tokens)]) });
  }
  if (sessions.length === 0) return { available: false, reason: `no Copilot sessions for ${dir} in ${root}` };
  return { available: true, recordsDir: root, sessions, problems };
}
