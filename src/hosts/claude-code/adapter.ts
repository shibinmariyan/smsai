import { parseJson } from "../../core/json-file.ts";
import { assertValid } from "../../config/schema.ts";
import { AGENTS_SCHEMA, type AgentsFile } from "../../config/team.ts";
import { CONFIG_PATHS } from "../../config/load.ts";
import { SetupError, type Desired, type HostAdapter, type HostContext, type JsonEntrySpec } from "../../setup/index.ts";
import { agentFile, parseModelMap } from "./agents.ts";
import { claudeCodeSettings } from "./settings.ts";

export const CLAUDE_CODE = "claude-code";
export const MODELS_PATH = ".smsai/models.json";
/** What the CLAUDE.md block imports: the Lead's card, the plan's "main instructions" form of the Lead as main session. */
export const LEAD_IMPORT = "@.smsai/agents/lead.md";

export const INSTRUCTION_FILE = "CLAUDE.md";
export const LOCAL_INSTRUCTION_FILE = "CLAUDE.local.md";
export const SETTINGS_FILE = ".claude/settings.json";
export const LOCAL_SETTINGS_FILE = ".claude/settings.local.json";

export function generateClaudeCode(ctx: HostContext): Desired {
  const agentsText = ctx.read(CONFIG_PATHS.agents);
  if (agentsText === null) throw new SetupError(`${CONFIG_PATHS.agents} not found`);
  const parsed = parseJson(agentsText, CONFIG_PATHS.agents);
  assertValid(AGENTS_SCHEMA, parsed, CONFIG_PATHS.agents);
  const agents = (parsed as AgentsFile).agents;
  const models = parseModelMap(ctx.read(MODELS_PATH));
  const files = agents.map((a) => {
    const card = ctx.read(`.smsai/agents/${a.id}.md`);
    if (card === null) throw new SetupError(`.smsai/agents/${a.id}.md not found: agent "${a.id}" has no card`);
    return { path: `.claude/agents/smsai-${a.id}.md`, content: agentFile(a, card, models), role: "generated" as const };
  });
  const settingsFile = ctx.mode === "local" ? LOCAL_SETTINGS_FILE : SETTINGS_FILE;
  const s = claudeCodeSettings({
    writablePaths: agents.flatMap((a) => a.writable_paths),
    mode: ctx.mode,
    ...(ctx.mode === "local" ? { absoluteProjectDir: ctx.projectDir } : {}),
  });
  const entries: JsonEntrySpec[] = s.entries.map((e) => ({ ...e, file: settingsFile }));
  // The Lead as main session: a marked block that imports its card, after the user says yes. Committed mode uses
  // CLAUDE.md (M0 H-22); local mode never edits CLAUDE.md, so it uses the untracked CLAUDE.local.md (M0 L-01,
  // decision M1-2), which the local exclude block hides from git.
  const blocks = ctx.consentInstructionFile && agents.some((a) => a.id === "lead")
    ? [{ file: ctx.mode === "local" ? LOCAL_INSTRUCTION_FILE : INSTRUCTION_FILE, id: "instructions", content: LEAD_IMPORT, style: "html" as const }]
    : [];
  return { files, entries, blocks };
}

export const claudeCodeAdapter: HostAdapter = { id: CLAUDE_CODE, generate: generateClaudeCode };
