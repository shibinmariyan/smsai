// Codex adapter (M4 item 6): the machine file `.codex/config.toml`, role files, skills and the Lead in AGENTS.md.
// The rules are in config.ts.
import { parseDocument } from "../../docs/frontmatter.ts";
import { parseJson } from "../../core/json-file.ts";
import { assertValid } from "../../config/schema.ts";
import { AGENTS_SCHEMA, type AgentsFile } from "../../config/team.ts";
import { CONFIG_PATHS } from "../../config/load.ts";
import { SetupError, type Desired, type HostAdapter, type HostContext } from "../../setup/index.ts";
import type { BlockSpec, FileSpec } from "../../setup/types.ts";
import { parseModelMap } from "../claude-code/agents.ts";
import { MODELS_PATH, pathPolicyOf } from "../claude-code/adapter.ts";
import { planClaudeSkills } from "../claude-code/skills.ts";
import { CODEX_CONFIG, CODEX_SKILLS_DIR, ROLE_PREFIX, ROLES_DIR, RUNNER_NOTE, codexConfigToml, existsOn, roleToml } from "./config.ts";

export const CODEX = "codex";
export const INSTRUCTION_FILE = "AGENTS.md";

export function generateCodex(ctx: HostContext): Desired {
  const agentsText = ctx.read(CONFIG_PATHS.agents);
  if (agentsText === null) throw new SetupError(`${CONFIG_PATHS.agents} not found`);
  const parsed = parseJson(agentsText, CONFIG_PATHS.agents);
  assertValid(AGENTS_SCHEMA, parsed, CONFIG_PATHS.agents);
  const agents = (parsed as AgentsFile).agents;
  const models = parseModelMap(ctx.read(MODELS_PATH), CODEX);
  const bodies = new Map<string, string>();
  for (const a of agents) {
    const card = ctx.read(`.smsai/agents/${a.id}.md`);
    if (card === null) throw new SetupError(`.smsai/agents/${a.id}.md not found: agent "${a.id}" has no card`);
    bodies.set(a.id, (card.startsWith("---json") ? parseDocument(card, `.smsai/agents/${a.id}.md`).body : card).replace(/^\n+/, ""));
  }
  const sk = planClaudeSkills(ctx, agents, (id) => bodies.get(id)!, CODEX_SKILLS_DIR);
  // The Lead is the main session (AGENTS.md), never a role: a role file cannot be the main session (H-20).
  const roles = agents.filter((a) => a.id !== "lead");
  const files: FileSpec[] = [
    { path: CODEX_CONFIG, content: codexConfigToml({ pathPolicy: pathPolicyOf(ctx), exists: existsOn(ctx.projectDir) }), role: "generated", machine: true },
    ...roles.map((a): FileSpec => {
      const model = models[a.model_tier];
      const stages = a.stages[0] === "*" ? "all stages" : `stages: ${a.stages.join(", ")}`;
      return { path: `${ROLES_DIR}/${ROLE_PREFIX}${a.id}.toml`, content: roleToml({ id: a.id, name: a.name, description: `SMSAI ${a.name} (${stages}). Started by the SMSAI Lead only.`, body: bodies.get(a.id)!, ...(model ? { model } : {}) }), role: "generated" };
    }),
    ...sk.files,
  ];
  // The Lead's card in AGENTS.md, after the user says yes (as the CLAUDE.md block on Claude Code). AGENTS.md does not
  // import other files (H-22), so the card is copied in and `sync` rewrites the block when the card changes.
  const blocks: BlockSpec[] = ctx.consentInstructionFile && agents.some((a) => a.id === "lead")
    ? [{ file: INSTRUCTION_FILE, id: "instructions", content: `${RUNNER_NOTE}\n\n${bodies.get("lead")!.replace(/\n+$/, "")}`, style: "html" }]
    : [];
  return { files, entries: [], blocks };
}

export const codexAdapter: HostAdapter = { id: CODEX, generate: generateCodex };
