// `smsai skill ...` (plan section 5; R38, R40, R42, R51).
//   suggest                                   read-only: skills to install from the confirmed facts (S3)
//   confirm --hash <h>                        decision (ask list): record the confirmed suggestions in smsai.json (decision S1)
//   check <path>                              read-only: every check `add` runs, and the hash to approve
//   add <path> --role <r>... --hash <h>       decision (ask list, R51): add a user skill to roles
//   remove <name> [--role <r>]                decision (ask list, R51): remove a user skill
//   list                                      read-only: user skills, their roles and whether their hash still matches
//   release-check [--dir d] [--deny-list f] [--require-deny-list]    the release check (R38)
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { withLock } from "../core/lock.ts";
import { loadSmsaiConfig, writeSmsaiConfig } from "../config/index.ts";
import { indexProject, isP1Path } from "../init/files.ts";
import { readJson } from "../core/json-file.ts";
import {
  PACKAGE_ROOT, UsageError, cliMessage, factsConfirmed, factsHash, loadTeam, parse, print, projectDirOf, refusal,
  type Handler, type Io,
} from "./common.ts";
import type { Problem } from "../run/index.ts";
import { ADAPTERS } from "./setup.ts";
import { SetupError, readLock, syncProject } from "../setup/index.ts";
import {
  addUserSkill, inspectUserSkill, loadCatalog, packSkillNames, releaseCheck, removeUserSkill, resolveRole, suggestSkills,
  userSkillRecords, verifyUserSkills, type Suggestions,
} from "../skills/index.ts";

const USAGE = "usage: smsai skill suggest | confirm --hash <h> | check <path> | add <path> --role <r> --hash <h> | remove <name> [--role <r>] | list | release-check [--dir <skills>] [--deny-list <file>]";
const CATALOG = join(PACKAGE_ROOT, "templates", "skills");
const MAX_READ = 1024 * 1024;

const smsaiJson = (project: string): string => join(project, ".smsai", "smsai.json");

const prob = (message: string): Problem => ({ code: "info", message });

function done(io: Io, json: boolean | undefined, id: string, text: string, lines: string[], data: unknown): number {
  if (json) io.out(JSON.stringify({ ok: true, message: cliMessage(id, text), ...(data as object) }, null, 2));
  else {
    io.out(text);
    for (const l of lines) io.out(l);
  }
  return 0;
}

/** Read a project file for the detectors: inside the project, never P1, bounded. */
function projectReader(project: string): (rel: string) => string | null {
  return (rel) => {
    if (isP1Path(rel)) return null;
    const abs = resolve(project, rel);
    if (!abs.startsWith(project + sep)) return null;
    try {
      return statSync(abs).size > MAX_READ ? null : readFileSync(abs, "utf8");
    } catch {
      return null;
    }
  };
}

/** Suggestions from the confirmed facts; null (with the reason) when the facts are not confirmed. */
function computeSuggestions(project: string): { s: Suggestions; factsSha256: string } | { reason: string } {
  if (!factsConfirmed(project)) return { reason: "The project facts are not confirmed, so there is nothing to suggest from. Run `smsai init`." };
  const factsSha256 = factsHash(project)!;
  const facts = readJson(join(project, ".smsai", "facts.json")) as Parameters<typeof suggestSkills>[0]["facts"];
  const s = suggestSkills({ facts, factsSha256, files: indexProject(project).files, read: projectReader(project), skills: loadCatalog(CATALOG) });
  return { s, factsSha256 };
}

function suggestLines(s: Suggestions): string[] {
  const L: string[] = [];
  L.push(s.suggested.length === 0 ? "suggested skills: none" : "suggested skills (confirm with `smsai skill confirm --hash <hash>`):");
  for (const x of s.suggested) L.push(`  ${x.skill} [${x.kind}]: ${x.reason}`);
  for (const n of s.noStackSkill) L.push(`  ${n.message}`);
  if (s.targets.length > 0) {
    L.push("platform targets:");
    for (const t of s.targets) L.push(`  ${t.package}: ${t.kind} (${t.platform}) from ${t.source}`);
  }
  if (s.versionFlags.length > 0) {
    L.push("reference versions (plan section 5, rule 6):");
    for (const f of s.versionFlags) L.push(`  ${f.status === "unknown" ? "unknown" : "older than the project"}: ${f.message}`);
  }
  if (s.notDetectable.length > 0) L.push(`not decided by files (add when a design needs one): ${s.notDetectable.join(", ")}`);
  L.push(`hash: ${s.hash}`);
  return L;
}

/**
 * Regenerate the host files after a skill add or remove (plan section 5: "runs `smsai sync`"). The plan says "for that role only";
 * sync is project-wide but idempotent, so every file other than the role's agent definition and the skill's own files comes out
 * "unchanged". Hand-edited generated files are skipped with a note, as with `smsai sync`. Returns the lines to print and whether sync stopped.
 */
function syncAfter(project: string): { lines: string[]; ok: boolean; data: unknown } {
  if (!readLock(project)) return { lines: ["sync: skipped, no .smsai/generated.lock (run `smsai setup`, then `smsai sync`)"], ok: true, data: { skipped: "no-lock" } };
  try {
    const r = syncProject({ projectDir: project, adapters: ADAPTERS });
    const lines = ["sync:"];
    for (const a of r.plan.actions) if (a.op !== "unchanged") lines.push(`  ${a.op} ${a.target} (${a.kind}, ${a.why})`);
    for (const c of r.plan.conflicts) lines.push(`  ${c.severity === "stop" ? "refused" : "note"}: ${c.target}: ${c.message}`);
    const ok = !r.plan.conflicts.some((c) => c.severity === "stop");
    return { lines, ok, data: r.plan };
  } catch (e) {
    if (e instanceof SetupError) return { lines: [`sync failed: ${e.message}`], ok: false, data: { error: e.message } };
    throw e;
  }
}

export const skill: Handler = (args, io) => {
  const [sub, ...rest] = args;
  switch (sub) {
    case "suggest": {
      const { values } = parse(rest, {});
      const r = computeSuggestions(projectDirOf(values));
      if ("reason" in r) return print(io, values.json, refusal("skill.facts-not-confirmed", r.reason));
      return done(io, values.json, "skill.suggest", `skill suggest: ${r.s.suggested.length} suggested`, suggestLines(r.s), r.s);
    }
    case "confirm": {
      const { values } = parse(rest, { hash: { type: "string" } });
      const project = projectDirOf(values);
      const r = computeSuggestions(project);
      if ("reason" in r) return print(io, values.json, refusal("skill.facts-not-confirmed", r.reason));
      if (!values.hash) return print(io, values.json, refusal("skill.hash-missing", "Pass the suggestion hash with --hash.", suggestLines(r.s).map((m) => (prob(m)))));
      if (values.hash !== r.s.hash) return print(io, values.json, refusal("skill.hash-mismatch", "The suggestions changed since the hash was shown. Run `smsai skill suggest` again.", [prob(`current hash ${r.s.hash}`)]));
      if (!existsSync(smsaiJson(project))) return print(io, values.json, refusal("skill.not-set-up", "There is no .smsai/smsai.json. Run `smsai setup` first."));
      withLock(join(project, ".smsai"), { command: "smsai skill confirm" }, () => {
        const cfg = loadSmsaiConfig(smsaiJson(project));
        writeSmsaiConfig(smsaiJson(project), {
          ...cfg,
          skills: { ...cfg.skills, installed: r.s.suggested.map((x) => x.skill), facts_sha256: r.factsSha256, targets: r.s.targets },
        });
      });
      const sy = syncAfter(project);
      const code = done(io, values.json, "skill.confirmed", `skill confirm: ${r.s.suggested.length} skill(s) recorded in .smsai/smsai.json (skills.installed).`, [...r.s.suggested.map((x) => `  ${x.skill}`), ...sy.lines], { installed: r.s.suggested.map((x) => x.skill), sync: sy.data });
      return sy.ok ? code : 1;
    }
    case "check":
    case "add": {
      const { values, positionals } = parse(rest, { role: { type: "string", multiple: true }, hash: { type: "string" } });
      if (positionals.length !== 1) throw new UsageError(USAGE);
      const project = projectDirOf(values);
      const insp = inspectUserSkill(positionals[0]!, { packNames: packSkillNames(project, loadCatalog(CATALOG).map((k) => k.name)) });
      const info = [
        ...(insp.name ? [`skill ${insp.name} ${insp.version ?? ""}`.trim()] : []),
        ...(insp.sha256 ? [`hash: ${insp.sha256}`] : []),
        ...insp.warnings.map((w) => `warning: ${w}`),
        ...insp.notices.map((n) => `notice: ${n}`),
      ];
      if (sub === "check") {
        if (insp.problems.length > 0) return print(io, values.json, refusal("skill.refused", "The skill cannot be added.", insp.problems.map((m) => (prob(m)))), info);
        return done(io, values.json, "skill.check", "skill check: ok, nothing was added", info, { name: insp.name, version: insp.version, sha256: insp.sha256, warnings: insp.warnings, notices: insp.notices });
      }
      if (!existsSync(smsaiJson(project))) return print(io, values.json, refusal("skill.not-set-up", "There is no .smsai/smsai.json. Run `smsai setup` first."));
      const wanted = values.role ?? [];
      if (wanted.length === 0) throw new UsageError("missing --role <role id or display name>");
      const agents = loadTeam(project).agents.agents;
      const roles: string[] = [];
      for (const w of wanted) {
        const id = resolveRole(w, agents);
        if (!id) return print(io, values.json, refusal("skill.unknown-role", `"${w}" is not a role of this team. Roles: ${agents.map((a) => a.id).join(", ")}.`));
        roles.push(id);
      }
      if (insp.problems.length > 0) return print(io, values.json, refusal("skill.refused", "The skill cannot be added.", insp.problems.map((m) => (prob(m)))));
      if (!values.hash) return print(io, values.json, refusal("skill.hash-missing", "Pass the hash of the skill you approved with --hash.", [prob(`hash of this skill: ${insp.sha256}`)]));
      if (values.hash !== insp.sha256) return print(io, values.json, refusal("skill.hash-mismatch", "The skill differs from the one that was approved.", [prob(`hash of this skill: ${insp.sha256}`)]));
      const r = withLock(join(project, ".smsai"), { command: "smsai skill add" }, () => addUserSkill(project, insp, roles));
      const sy = syncAfter(project);
      const code = done(io, values.json, "skill.added", `skill add: ${r.name} ${r.replaced ? "replaced" : "added"} for ${r.roles.join(", ")}.`, [...info, ...sy.lines], { ...r, sync: sy.data });
      return sy.ok ? code : 1;
    }
    case "remove": {
      const { values, positionals } = parse(rest, { role: { type: "string" } });
      if (positionals.length !== 1) throw new UsageError(USAGE);
      const project = projectDirOf(values);
      if (!existsSync(smsaiJson(project))) return print(io, values.json, refusal("skill.not-set-up", "There is no .smsai/smsai.json. Run `smsai setup` first."));
      let role: string | undefined;
      if (values.role !== undefined) {
        role = resolveRole(values.role, loadTeam(project).agents.agents) ?? undefined;
        if (!role) return print(io, values.json, refusal("skill.unknown-role", `"${values.role}" is not a role of this team.`));
      }
      const r = withLock(join(project, ".smsai"), { command: "smsai skill remove" }, () => removeUserSkill(project, positionals[0]!, role));
      if (!r.ok) return print(io, values.json, refusal("skill.not-removed", r.reason));
      const sy = syncAfter(project);
      const code = done(io, values.json, "skill.removed", `skill remove: ${r.name} ${r.deleted ? "removed" : `kept for ${r.remainingRoles.join(", ")}`}.`, sy.lines, { ...r, sync: sy.data });
      return sy.ok ? code : 1;
    }
    case "list": {
      const { values } = parse(rest, {});
      const project = projectDirOf(values);
      const states = verifyUserSkills(project);
      const recs = userSkillRecords(project);
      const lines = states.map((s) => `  ${s.name}: ${s.status}${s.status === "ok" ? "" : s.status === "incompatible" ? ` (needs SMSAI ${s.requires}; not loaded on this version)` : " (not loaded until added again)"}; roles ${s.roles.join(", ")}; sha256 ${recs[s.name]?.sha256}`);
      return done(io, values.json, "skill.list", `user skills: ${states.length}`, lines, { skills: states });
    }
    case "release-check": {
      const { values } = parse(rest, { dir: { type: "string" }, "deny-list": { type: "string" }, "require-deny-list": { type: "boolean" } });
      const dir = resolve(values.dir ?? CATALOG);
      const r = releaseCheck(dir, {
        ...(values["deny-list"] ? { denyListPath: resolve(values["deny-list"]) } : {}),
        ...(values["require-deny-list"] ? { requireDenyList: true } : {}),
      });
      if (values.json) io.out(JSON.stringify({ dir, ...r }, null, 2));
      else {
        io.out(`release check: ${dir}: ${r.ok ? "ok" : `${r.failures.length} failure(s)`}`);
        for (const f of r.failures) io.out(`  [${f.kind}] ${f.message}`);
        for (const w of r.warnings) io.out(`  warning: ${w}`);
      }
      return r.ok ? 0 : 1;
    }
    default:
      throw new UsageError(USAGE);
  }
};
