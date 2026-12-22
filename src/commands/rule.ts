// `smsai rule ...` (plan section 8, item 12; R52). Instructed rules: Markdown with JSON front matter.
//   add <path> [--role r]... [--stage s]... --hash <h>   decision (ask list): copy the rule into .smsai/rules/ after approval
//   remove <id>                                          decision (ask list): remove a rule that was added from the chat
//   list                                                 read-only: rules, their layer, strength and whether the hash still matches
// `add` without --hash, or with a wrong one, changes nothing and prints what the dialog is deciding (and the hash to pass).
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { excludedBy, frontMatterRequires, installedVersion } from "../upgrade/compat.ts";
import { withLock } from "../core/lock.ts";
import { isP1Path } from "../init/files.ts";
import { inspectRule, type Rule } from "../policy/rules.ts";
import { resolveRole } from "../skills/user.ts";
import {
  UsageError, cliMessage, loadTeam, parse, print, projectDirOf, refusal, smsaiHome, sha256, userName,
  type Handler, type Io, type Outcome,
} from "./common.ts";
import { RULES_DIR, logEvent, readGovernance, writeGovernance, type RuleRecord } from "./governance.ts";

const USAGE = "usage: smsai rule add <path> [--role <r>]... [--stage <s>]... --hash <h> | remove <id> | list";

const prob = (message: string) => ({ code: "info", message });
const rulePath = (project: string, id: string): string => join(project, RULES_DIR, `${id}.md`);

/** The text the Lead shows before the dialog: what the rule is, what it applies to, what it can't do. */
export function ruleView(rule: Rule, roles: string[], stages: string[], notices: string[]): string[] {
  return [
    `rule ${rule.id} ${rule.version} (owner ${rule.owner}): ${rule.title}`,
    `strength: instructed (guidance only; it grants nothing and loosens nothing)`,
    `applies to roles: ${roles.length ? roles.join(", ") : "all"}; stages: ${stages.length ? stages.join(", ") : "all"}`,
    `triggers: keywords [${rule.triggers.keywords.join(", ")}] paths [${rule.triggers.paths.join(", ")}]`,
    ...notices.map((n) => `warning: ${n}`),
    `hash: ${rule.sha256}`,
  ];
}

function readSource(path: string): { bytes: Buffer } | { problem: string } {
  const abs = resolve(path);
  let st;
  try {
    st = lstatSync(abs);
  } catch {
    return { problem: `${path}: not found` };
  }
  if (st.isSymbolicLink() || !st.isFile()) return { problem: `${path}: only a regular file is accepted` };
  if (!/\.md$/i.test(abs)) return { problem: `${path}: a rule is a Markdown (.md) file` };
  if (isP1Path(abs.replaceAll("\\", "/").replace(/^\/+/, ""))) return { problem: `${path}: the path is on the P1 list (sensitive data)` };
  return { bytes: readFileSync(abs) };
}

export const rule: Handler = (args: string[], io: Io) => {
  const [sub, ...rest] = args;
  switch (sub) {
    case "add": {
      const { values, positionals } = parse(rest, { role: { type: "string", multiple: true }, stage: { type: "string", multiple: true }, hash: { type: "string" } });
      if (positionals.length !== 1) throw new UsageError(USAGE);
      const project = projectDirOf(values);
      const team = loadTeam(project);
      const src = readSource(positionals[0]!);
      if ("problem" in src) return print(io, values.json, refusal("rule.refused", "The rule cannot be added.", [prob(src.problem)]));
      const insp = inspectRule(src.bytes, positionals[0]!);
      if (!insp.rule) return print(io, values.json, refusal("rule.refused", "The rule cannot be added.", insp.problems.map(prob)));
      const r = insp.rule;
      const problems: string[] = [];
      const agents = team.agents.agents;
      const roles = (values.role?.length ? values.role : r.roles).map((x) => resolveRole(x, agents) ?? (problems.push(`"${x}" is not a role of this team`), x));
      const stageIds = new Set(team.stages.stages.map((s) => s.id));
      const stages = values.stage?.length ? values.stage : r.stages;
      for (const s of stages) if (!stageIds.has(s)) problems.push(`"${s}" is not a stage of this team`);
      if (existsSync(join(smsaiHome(io), "org", "rules", `${r.id}.md`))) problems.push(`the id ${r.id} belongs to an organisation rule; a project rule can't replace it`);
      const gov = readGovernance(project);
      const existing = gov.items.find((i) => i.kind === "rule" && i.id === r.id);
      if (!existing && existsSync(rulePath(project, r.id))) problems.push(`.smsai/rules/${r.id}.md exists but was not added from the chat; remove it through code review first`);
      if (problems.length > 0) return print(io, values.json, refusal("rule.refused", "The rule cannot be added.", problems.map(prob)));
      const view = ruleView(r, roles, stages, insp.notices);
      if (!values.hash) return print(io, values.json, refusal("rule.hash-missing", "Pass the hash of the rule you approved with --hash.", view.map(prob)));
      if (values.hash !== r.sha256) return print(io, values.json, refusal("rule.hash-mismatch", "The rule differs from the one that was approved.", [prob(`hash of this rule: ${r.sha256}`)]));
      const now = new Date();
      withLock(join(project, ".smsai"), { command: "smsai rule add" }, (lock) => {
        mkdirSync(join(project, RULES_DIR), { recursive: true });
        writeFileSync(rulePath(project, r.id), src.bytes);
        const rec: RuleRecord = { kind: "rule", id: r.id, layer: "project", sha256: r.sha256, version: r.version, roles, stages, by: userName(io), at: now.toISOString() };
        writeGovernance(project, { schema: 1, items: [...gov.items.filter((i) => !(i.kind === "rule" && i.id === r.id)), rec] });
        logEvent(project, lock, existing ? "rule.replace" : "rule.add", { id: r.id, version: r.version, hash: r.sha256, by: userName(io), approved: "host-dialog" }, now);
      });
      const out: Outcome = { ok: true, message: cliMessage("rule.added", `rule add: ${r.id} ${existing ? "replaced" : "added"} (instructed).`) };
      return print(io, values.json, out, view);
    }
    case "remove": {
      const { values, positionals } = parse(rest, {});
      if (positionals.length !== 1) throw new UsageError(USAGE);
      const id = positionals[0]!;
      const project = projectDirOf(values);
      const gov = readGovernance(project);
      const rec = gov.items.find((i): i is RuleRecord => i.kind === "rule" && i.id === id);
      if (!rec) {
        const layer = existsSync(join(smsaiHome(io), "org", "rules", `${id}.md`)) ? "the organisation layer (~/.smsai/org/), set by an admin outside the chat"
          : existsSync(rulePath(project, id)) ? "the repository's own files, not added from the chat; change it through code review"
          : null;
        return print(io, values.json, refusal("rule.not-removed", layer ? `${id} belongs to ${layer}. Only rules added from the chat can be removed here.` : `There is no rule ${id} added from the chat. Pack rules can't be removed: add a stricter one instead.`));
      }
      const now = new Date();
      withLock(join(project, ".smsai"), { command: "smsai rule remove" }, (lock) => {
        rmSync(rulePath(project, id), { force: true });
        writeGovernance(project, { schema: 1, items: gov.items.filter((i) => i !== rec) });
        logEvent(project, lock, "rule.remove", { id, hash: rec.sha256, added_by: rec.by, removed_by: userName(io), approved: "host-dialog" }, now);
      });
      return print(io, values.json, { ok: true, message: cliMessage("rule.removed", `rule remove: ${id} removed (added by ${rec.by}).`) });
    }
    case "list": {
      const { values } = parse(rest, {});
      const project = projectDirOf(values);
      const states = listRules(project);
      if (values.json) io.out(JSON.stringify({ rules: states }, null, 2));
      else {
        io.out(`rules: ${states.length}`);
        for (const s of states) io.out(`  ${s.id} ${s.version} [project, instructed]: ${s.status}${s.status === "ok" ? "" : s.status === "incompatible" ? ` (needs SMSAI ${s.requires}; not loaded on this version)` : " (not loaded until added again)"}; roles ${s.roles.join(", ") || "all"}; stages ${s.stages.join(", ") || "all"}; added by ${s.by}`);
      }
      return 0;
    }
    default:
      throw new UsageError(USAGE);
  }
};

export interface RuleState extends RuleRecord { status: "ok" | "changed" | "missing" | "incompatible"; /** The `requires_smsai` range that excludes the installed SMSAI. */ requires?: string }

/** Added rules and whether each file still has its recorded hash. A changed or missing rule is not applied. */
export function listRules(project: string, installed: string | undefined = installedVersion()): RuleState[] {
  return readGovernance(project).items.filter((i): i is RuleRecord => i.kind === "rule").map((rec): RuleState => {
    const f = rulePath(project, rec.id);
    if (!existsSync(f)) return { ...rec, status: "missing" };
    if (sha256(readFileSync(f)) !== rec.sha256) return { ...rec, status: "changed" };
    // `requires_smsai`: a rule the installed SMSAI does not fit is not applied (plan section 7, "User-added items").
    const excluded = installed === undefined ? null : excludedBy(frontMatterRequires(f), installed);
    return excluded === null ? { ...rec, status: "ok" } : { ...rec, status: "incompatible", requires: excluded };
  });
}
