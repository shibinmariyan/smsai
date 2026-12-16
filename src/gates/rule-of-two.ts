// The rule of two (plan section 8 item 19, R56): no stage holds untrusted outside input, access to private data and a way to
// change state or send data out, all at once. `smsai policy check` refuses a stage that would. Pure: reads the agents' host-neutral
// tool lists (config/team.ts) and any tools a project policy grants a role.
import type { AgentDefinition } from "../config/team.ts";

/** Tools that bring in untrusted outside content: web pages and MCP tool output. Names are the host-neutral ones; `mcp` and `mcp__*`/`mcp:*` match any MCP tool. */
export const UNTRUSTED_INPUT_TOOLS: readonly string[] = ["web", "web-fetch", "web-search", "fetch", "browser"];
/** Tools that read private data: project files, search over them, a shell (which can read anything the sandbox allows), database reads. */
export const PRIVATE_DATA_TOOLS: readonly string[] = ["read", "search", "shell", "db-read"];
/** Tools that change state or send data out. */
export const STATE_CHANGE_TOOLS: readonly string[] = ["write", "edit", "shell", "notebook-edit"];

export const isUntrustedInputTool = (t: string): boolean => UNTRUSTED_INPUT_TOOLS.includes(t) || /^mcp(?:$|[_:-])/.test(t);

export interface RuleOfTwoViolation {
  agent: string;
  /** Stages the agent runs (`*` for the Lead, every stage). */
  stages: string[];
  untrusted: string[];
  privateData: string[];
  changes: string[];
  message: string;
}

export interface RuleOfTwoOptions {
  /** Tools a project policy grants each agent in addition to its card (agent id to tool names). */
  grants?: Readonly<Record<string, readonly string[]>>;
  /** Tools every use of which waits on the user's dialog (the host's ask list), such as the Lead's fetch: not counted as held. */
  askListed?: readonly string[];
}

/** One violation per agent whose tool list holds all three; none when every agent holds at most two. */
export function checkRuleOfTwo(agents: readonly Pick<AgentDefinition, "id" | "stages" | "tools">[], opts: RuleOfTwoOptions = {}): RuleOfTwoViolation[] {
  const ask = new Set(opts.askListed ?? []);
  const out: RuleOfTwoViolation[] = [];
  for (const a of agents) {
    const tools = [...new Set([...a.tools, ...(opts.grants?.[a.id] ?? [])])].filter((t) => !ask.has(t));
    const untrusted = tools.filter(isUntrustedInputTool);
    const privateData = tools.filter((t) => PRIVATE_DATA_TOOLS.includes(t));
    const changes = tools.filter((t) => STATE_CHANGE_TOOLS.includes(t));
    if (untrusted.length === 0 || privateData.length === 0 || changes.length === 0) continue;
    out.push({
      agent: a.id,
      stages: [...a.stages],
      untrusted,
      privateData,
      changes,
      message: `${a.id} (stages ${a.stages.join(", ")}) would hold untrusted outside input (${untrusted.join(", ")}), private data (${privateData.join(", ")}) and a way to change state or send data out (${changes.join(", ")}); take away either its write tools or its private-data reads for that stage, or fetch through the Lead`,
    });
  }
  return out;
}
