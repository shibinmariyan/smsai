import { parseDocument } from "../../docs/frontmatter.ts";
import { parseJson } from "../../core/json-file.ts";
import { assertValid } from "../../config/schema.ts";
import { AGENTS_SCHEMA, type AgentsFile } from "../../config/team.ts";
import { CONFIG_PATHS } from "../../config/load.ts";
import { SetupError, type Desired, type HostAdapter, type HostContext, type JsonEntrySpec } from "../../setup/index.ts";
import { agentFile, parseModelMap } from "./agents.ts";
import { confirmedSourceFolders } from "../../init/source-folders.ts";
import { DEFAULT_DOCS_DIR } from "../../config/smsai-json.ts";
import { planClaudeSkills } from "./skills.ts";
import { DEPENDENCY_HOOK_ENTRY, DEPENDENCY_HOOK_PATH, DEPENDENCY_HOOK_SCRIPT } from "./dependency-hook.ts";
import { claudeCodeSettings, type DeveloperWrites } from "./settings.ts";

export const CLAUDE_CODE = "claude-code";
export const MODELS_PATH = ".smsai/models.json";
/** What the CLAUDE.md block imports: the Lead's card, the plan's "main instructions" form of the Lead as main session. */
export const LEAD_IMPORT = "@.smsai/agents/lead.md";

export const INSTRUCTION_FILE = "CLAUDE.md";
export const LOCAL_INSTRUCTION_FILE = "CLAUDE.local.md";
export const SETTINGS_FILE = ".claude/settings.json";
export const LOCAL_SETTINGS_FILE = ".claude/settings.local.json";

/** Developer write paths: the confirmed source folders and `<docs>/impl/**`; none until the user confirms (decision M1-3). */
export function developerWrites(read: (rel: string) => string | null): DeveloperWrites {
  const c = confirmedSourceFolders(read);
  if (c.state === "pending") return { state: "pending", reason: c.reason, folders: [], paths: [] };
  let docs = DEFAULT_DOCS_DIR;
  try {
    const cfg = JSON.parse(read(".smsai/smsai.json") ?? "{}") as { docs?: unknown };
    if (typeof cfg.docs === "string" && cfg.docs) docs = cfg.docs;
  } catch {
    // an unreadable smsai.json is reported by doctor; the default folder applies here
  }
  const impl = `${docs.replace(/\\/g, "/").replace(/^(\.\/)+/, "").replace(/\/+$/, "")}/impl/**`;
  return { state: "confirmed", reason: "", folders: c.folders, paths: [...c.folders, impl] };
}

export function generateClaudeCode(ctx: HostContext): Desired {
  const agentsText = ctx.read(CONFIG_PATHS.agents);
  if (agentsText === null) throw new SetupError(`${CONFIG_PATHS.agents} not found`);
  const parsed = parseJson(agentsText, CONFIG_PATHS.agents);
  assertValid(AGENTS_SCHEMA, parsed, CONFIG_PATHS.agents);
  const agents = (parsed as AgentsFile).agents;
  const models = parseModelMap(ctx.read(MODELS_PATH));
  const cards = new Map<string, string>();
  for (const a of agents) {
    const card = ctx.read(`.smsai/agents/${a.id}.md`);
    if (card === null) throw new SetupError(`.smsai/agents/${a.id}.md not found: agent "${a.id}" has no card`);
    cards.set(a.id, card);
  }
  const cardBody = (id: string): string => {
    const c = cards.get(id)!;
    return c.startsWith("---json") ? parseDocument(c, `.smsai/agents/${id}.md`).body : c;
  };
  const sk = planClaudeSkills(ctx, agents, cardBody);
  const files = [
    ...agents.map((a) => ({ path: `.claude/agents/smsai-${a.id}.md`, content: agentFile(a, cards.get(a.id)!, models, sk.byAgent.get(a.id) ?? []), role: "generated" as const })),
    ...sk.files,
    // R60: the dependency check before a package install. Hook format verified on Claude Code 2.1.339 by probe K-04.
    { path: DEPENDENCY_HOOK_PATH, content: DEPENDENCY_HOOK_SCRIPT, role: "generated" as const },
  ];
  const settingsFile = ctx.mode === "local" ? LOCAL_SETTINGS_FILE : SETTINGS_FILE;
  const s = claudeCodeSettings({
    writablePaths: agents.flatMap((a) => a.writable_paths),
    ...(agents.some((a) => a.writable_paths.includes("**")) ? { developerPaths: developerWrites((r) => ctx.read(r)).paths } : {}),
    mode: ctx.mode,
    ...(ctx.mode === "local" ? { absoluteProjectDir: ctx.projectDir } : {}),
  });
  const entries: JsonEntrySpec[] = [
    ...s.entries.map((e) => ({ ...e, file: settingsFile })),
    { file: settingsFile, path: ["hooks", "PreToolUse"], op: "add", value: DEPENDENCY_HOOK_ENTRY },
  ];
  // The Lead as main session: a marked block that imports its card, after the user says yes. Committed mode uses
  // CLAUDE.md (M0 H-22); local mode never edits CLAUDE.md, so it uses the untracked CLAUDE.local.md (M0 L-01,
  // decision M1-2), which the local exclude block hides from git.
  const blocks = ctx.consentInstructionFile && agents.some((a) => a.id === "lead")
    ? [{ file: ctx.mode === "local" ? LOCAL_INSTRUCTION_FILE : INSTRUCTION_FILE, id: "instructions", content: LEAD_IMPORT, style: "html" as const }]
    : [];
  return { files, entries, blocks };
}

export const claudeCodeAdapter: HostAdapter = { id: CLAUDE_CODE, generate: generateClaudeCode };
