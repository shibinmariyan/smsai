// `smsai setup`, `sync`, `uninstall` and `doctor` (plan section 7, "Installation and project setup"; R9, R23, R53, R54).
import { COPILOT } from "../hosts/copilot/adapter.ts";
import { writeUserSettings } from "../hosts/copilot/settings-check.ts";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { loadSmsaiConfig, type TeamConfig } from "../config/index.ts";
import { readJson } from "../core/json-file.ts";
import { verifyLog } from "../core/audit-log.ts";
import { checkContent } from "../content/content.ts";
import { checkDownstream, verifyApprovals } from "../documents/index.ts";
import { skippedUserSkills } from "../hosts/claude-code/skills.ts";
import { ADAPTERS, DEFAULT_HOST, HOSTS, PREVIEW_HOSTS, hostSupport, projectHosts, type HostSupport } from "../hosts/registry.ts";
import { defaultSeed, inspectInstall, readLock, setupProject, syncProject, uninstallProject, SetupError, type Plan, type Mode } from "../setup/index.ts";
import { docsDirOf, PACKAGE_ROOT, packageVersion, parse, projectDirOf, smsaiHome, unseenApprovalProblems, UsageError, type Handler, type Io } from "./common.ts";
import { reconcileBugs } from "../bugs/index.ts";
import { loadSecretRules } from "../gates/secret-rules.ts";
import { detectCollisions } from "../documents/index.ts";
import { baseAddedDocs } from "../git/base-docs.ts";
import { confirmedFacts } from "../run/branch.ts";
import { projectLayout } from "../run/clearance.ts";
import { checkVersions } from "../upgrade/check.ts";
import { describeIncompatible, findIncompatible } from "../upgrade/compat.ts";
import { versionMessage } from "../run/context.ts";
import { BudgetConfigError, parseBudgets } from "../usage/index.ts";

export { ADAPTERS };

function printPlan(io: Io, plan: Plan, diffs: boolean): void {
  for (const a of plan.actions) {
    if (a.op === "unchanged") continue;
    io.out(`  ${a.op} ${a.target} (${a.kind}, ${a.why})`);
    if (diffs && a.diff) for (const l of a.diff.split("\n")) io.out(`      ${l}`);
  }
  for (const c of plan.conflicts) io.out(`  ${c.severity === "stop" ? "refused" : "note"}: ${c.target}: ${c.message}`);
}

/** The short form of a plan, for a setup that was applied: files by folder, settings entries by file. `--dry-run` lists everything. */
function printSummary(io: Io, plan: Plan): void {
  const groups = new Map<string, number>();
  for (const a of plan.actions) {
    if (a.op === "unchanged") continue;
    const where = a.kind === "file" ? `${dirname(a.target)}/` : a.kind === "entry" ? `${a.target.split(" ")[0]} (settings entries)` : `${a.target} (block)`;
    const key = `${a.op} ${where}`;
    groups.set(key, (groups.get(key) ?? 0) + 1);
  }
  for (const [k, n] of groups) io.out(`  ${k}: ${n}`);
  for (const c of plan.conflicts) io.out(`  ${c.severity === "stop" ? "refused" : "note"}: ${c.target}: ${c.message}`);
  io.out("  (use --dry-run to list every file and entry)");
}

const stops = (plan: Plan): boolean => plan.conflicts.some((c) => c.severity === "stop");

function run(io: Io, fn: () => number): number {
  try {
    return fn();
  } catch (e) {
    if (e instanceof SetupError) {
      io.err(`error: ${e.message}`);
      return 1;
    }
    throw e;
  }
}

export const setup: Handler = (args, io) => {
  const { values } = parse(args, {
    hosts: { type: "string" }, add: { type: "string", multiple: true }, remove: { type: "string", multiple: true },
    mode: { type: "string" }, "dry-run": { type: "boolean" }, "consent-instructions": { type: "boolean" }, overwrite: { type: "string", multiple: true },
    "consent-user-settings": { type: "boolean" }, "preview-host": { type: "string", multiple: true },
  });
  const project = projectDirOf(values);
  const cfgFile = join(project, ".smsai", "smsai.json");
  const existing = existsSync(cfgFile) ? loadSmsaiConfig(cfgFile) : null;
  const mode = (values.mode ?? existing?.mode ?? "committed") as Mode;
  if (mode !== "committed" && mode !== "local") throw new UsageError(`--mode must be committed or local, not "${mode}"`);
  let hosts = values.hosts ? values.hosts.split(",").map((h) => h.trim()).filter(Boolean) : (existing?.hosts.length ? existing.hosts : [DEFAULT_HOST]);
  hosts = [...new Set([...hosts, ...(values.add ?? [])])].filter((h) => !(values.remove ?? []).includes(h));
  // A preview host is added only when asked for by name; a project already set up for it keeps it.
  const preview = hosts.filter((h) => PREVIEW_HOSTS.includes(h) && !(values["preview-host"] ?? []).includes(h) && !existing?.hosts.includes(h));
  if (preview.length) throw new UsageError(`${preview.join(", ")}: built, but not yet through its end-to-end test with a real model, so this release does not support it. To try it anyway, add --preview-host ${preview.join(" --preview-host ")}`);
  const dry = values["dry-run"] === true;
  return run(io, () => {
    const r = setupProject({
      projectDir: project, mode, hosts, adapters: ADAPTERS, version: packageVersion(), seed: defaultSeed(),
      consentInstructionFile: values["consent-instructions"] === true, dryRun: dry,
      ...(values.overwrite ? { overwrite: new Set(values.overwrite) } : {}),
    });
    if (values.json) io.out(JSON.stringify(r, null, 2));
    else {
      io.out(dry ? "setup (dry run, nothing written):" : r.applied ? "setup:" : "setup refused:");
      if (dry || !r.applied) printPlan(io, r.plan, dry);
      else printSummary(io, r.plan);
      if (values["consent-instructions"] !== true) io.out(`note: no ${mode === "local" ? "CLAUDE.local.md" : "CLAUDE.md"} block was written; the Lead is not wired until you rerun with --consent-instructions`);
      // Copilot's sandbox policy lives in the user's own settings (decision C2): written only with consent, never removed.
      if (hosts.includes(COPILOT)) {
        if (values["consent-user-settings"] === true && r.applied && !dry) {
          const w = writeUserSettings();
          io.out(w.changed.length ? `copilot: added SMSAI's sandbox policy to ${w.file} (${w.changed.length} change(s)); every MCP server you have now runs outside Copilot's sandbox; uninstall leaves it, as other projects share it` : `copilot: ${w.file} already holds SMSAI's sandbox policy`);
        } else io.out("note: Copilot's sandbox policy is in your user settings (~/.copilot/settings.json), which SMSAI changes only with --consent-user-settings; with it, every MCP server you have runs outside Copilot's sandbox");
      }
      if (r.applied) io.out("next: on an existing project run `smsai init --scan`");
    }
    return stops(r.plan) ? 1 : 0;
  });
};

export const sync: Handler = (args, io) => {
  const { values } = parse(args, { "dry-run": { type: "boolean" }, overwrite: { type: "string", multiple: true }, "consent-instructions": { type: "boolean" } });
  return run(io, () => {
    const dry = values["dry-run"] === true;
    const r = syncProject({
      projectDir: projectDirOf(values), adapters: ADAPTERS, dryRun: dry,
      ...(values.overwrite ? { overwrite: new Set(values.overwrite) } : {}),
      ...(values["consent-instructions"] ? { consentInstructionFile: true } : {}),
    });
    if (values.json) io.out(JSON.stringify(r, null, 2));
    else {
      io.out(dry ? "sync (dry run, nothing written):" : "sync:");
      printPlan(io, r.plan, dry);
    }
    return stops(r.plan) ? 1 : 0;
  });
};

export const uninstall: Handler = (args, io) => {
  const { values } = parse(args, { "dry-run": { type: "boolean" } });
  return run(io, () => {
    const dry = values["dry-run"] === true;
    const r = uninstallProject({ projectDir: projectDirOf(values), dryRun: dry });
    if (values.json) io.out(JSON.stringify(r, null, 2));
    else {
      io.out(dry ? "uninstall (dry run, nothing removed):" : "uninstall:");
      printPlan(io, r.plan, dry);
    }
    return stops(r.plan) ? 1 : 0;
  });
};

interface Finding { severity: "stop" | "warn" | "note"; source: string; message: string; file?: string }

export const doctor: Handler = (args, io) => {
  const { values } = parse(args, { host: { type: "string" }, "verify-approvals": { type: "boolean" }, generated: { type: "string" }, "smsai-dir": { type: "string" } });
  const project = projectDirOf(values);
  const smsaiDir = values["smsai-dir"] ?? join(project, ".smsai");
  const findings: Finding[] = [];
  const lock = readLock(project);
  // The hosts to check: --host, else every host the project was set up for.
  let hosts: HostSupport[];
  if (values.host) {
    const h = hostSupport(values.host);
    if (!h) {
      io.err(`doctor: unknown host "${values.host}"; known: ${HOSTS.map((x) => x.id).join(", ")}`);
      return 2;
    }
    hosts = [h];
  } else {
    const p = projectHosts(project, lock);
    hosts = p.hosts;
    for (const id of p.unknown) findings.push({ severity: "stop", source: "hosts", message: `the project is set up for host "${id}", which this SMSAI does not know (known: ${HOSTS.map((x) => x.id).join(", ")})` });
  }

  // 1. Host settings (M0 check), per host. The generated allow rules come from the lock's recorded entries, or from
  // --generated (a file keyed by host id with "-" as "_", e.g. { "claude_code": { "allow": [...] } }).
  const generated = values.generated && existsSync(values.generated) ? (readJson(values.generated) as Record<string, { allow?: string[] }>) : null;
  const tag = (h: HostSupport, source: string): string => (hosts.length > 1 ? `${source} ${h.id}` : source);
  const levels: Array<{ host: string; level: string }> = [];
  for (const h of hosts) {
    const settings = h.checkSettings(project, lock, generated ? generated[h.id.replaceAll("-", "_")]?.allow ?? [] : undefined);
    levels.push({ host: h.id, level: settings.level });
    for (const f of settings.findings) findings.push({ severity: f.severity, source: tag(h, "settings"), message: `${f.message}${f.rule ? ` [${f.rule}]` : ""}`, ...(f.file ? { file: f.file } : {}) });
  }

  // 2. Install: hand edits, missing or stale files.
  const inst = inspectInstall({ projectDir: project, adapters: ADAPTERS });
  for (const f of inst.findings) findings.push({ severity: "stop", source: "install", message: f.message, file: f.target });

  // 2b. User skills (plan section 5 "Changes"): a changed or missing one is not loaded, and the report says so. This is a
  // warning, not a stop: the project is consistent and safe, the skill is simply skipped until `smsai skill add` is run again.
  for (const u of skippedUserSkills(project)) findings.push({ severity: "warn", source: "skills", message: u.message });

  // 2c. Versions (plan section 7; R10): what the runner would refuse at its next call, and the skills, rules and policy files whose
  // `requires_smsai` excludes this SMSAI (not loaded). Read-only; `smsai upgrade` is the remedy the messages name.
  const installed = packageVersion();
  const vd = checkVersions({ installed }, project, null);
  if (!vd.ok) {
    const m = versionMessage(vd);
    findings.push({ severity: "stop", source: "versions", message: `${m.text} [${m.id}]` });
  }
  for (const i of findIncompatible(project, installed, join(smsaiHome(io), "org", "policy.json"))) findings.push({ severity: "warn", source: "versions", message: describeIncompatible(i, installed), file: i.file });

  // 3. Team config and the writable paths the settings could not turn into rules.
  let team: TeamConfig | null = null;
  try {
    if (existsSync(join(smsaiDir, "agents.json"))) team = (loadTeamConfigSafe(smsaiDir));
  } catch (e) {
    findings.push({ severity: "stop", source: "config", message: (e as Error).message });
  }
  const readRel = (r: string): string | null => (existsSync(join(project, r)) ? readFileSync(join(project, r), "utf8") : null);
  for (const h of hosts) for (const n of h.doctorNotes(project, lock, team, readRel)) findings.push({ ...n, source: tag(h, n.source) });

  // 3b. Budgets (plan section 9): a budget the runner cannot read stops the run, so say which field is wrong before a run starts.
  if (existsSync(join(smsaiDir, "smsai.json"))) {
    try {
      parseBudgets(loadSmsaiConfig(join(smsaiDir, "smsai.json")).budgets);
    } catch (e) {
      if (e instanceof BudgetConfigError) findings.push({ severity: "stop", source: "budgets", message: e.message, file: join(smsaiDir, "smsai.json") });
    }
  }

  // 4. Frozen documents and the log chain.
  try {
    const v = verifyApprovals(docsDirOf(project));
    for (const p of v.problems) findings.push({ severity: "stop", source: "approvals", message: p.message, file: p.path });
    for (const u of v.unreadable) findings.push({ severity: "stop", source: "documents", message: u.error, file: u.path });
    // E3 (R32): what is stale downstream of a superseded document. A void approval is already reported above.
    const voidIds = new Set(v.problems.map((p) => p.id));
    for (const s of checkDownstream(docsDirOf(project)).stale) {
      if (s.kind === "approval-void" && voidIds.has(s.id)) continue;
      findings.push({ severity: "stop", source: "downstream", message: `${s.reason} (${s.action})` });
    }
  } catch (e) {
    findings.push({ severity: "stop", source: "documents", message: (e as Error).message });
  }
  if (existsSync(join(smsaiDir, "logs"))) {
    const l = verifyLog(smsaiDir);
    for (const p of l.problems) findings.push({ severity: "stop", source: "log", message: p.problem, file: `${p.file}:${p.line}` });
  }

  // 4b. Governance records: bug files against the runner's record (R36), the project's secret rules (R22), approvals no view backs (R58)
  // and document ids that collide with the base branch (R39). Document ids are renumbered only on the user's say-so; the plan defines no
  // command for it, so doctor reports the collision and what the plan says should happen to it.
  if (existsSync(smsaiDir)) {
    try {
      const r = reconcileBugs({ projectDir: project, docsDir: docsDirOf(project) });
      for (const p of r.problems) findings.push({ severity: "stop", source: "bugs", message: `${p.id}: ${p.message}` });
      for (const id of r.adopted) findings.push({ severity: "note", source: "bugs", message: `${id} was filed by an agent or teammate and is now registered as new` });
      for (const id of r.repaired) findings.push({ severity: "note", source: "bugs", message: `${id} was completed from the runner's record after an interrupted write` });
    } catch (e) {
      findings.push({ severity: "stop", source: "bugs", message: (e as Error).message });
    }
    for (const p of loadSecretRules(project).problems) findings.push({ severity: "stop", source: "secret-rules", message: `${p.at}: ${p.message}`, file: join(smsaiDir, "secret-rules.json") });
    try {
      for (const u of unseenApprovalProblems(io, project)) findings.push({ severity: "stop", source: "approvals", message: `${u.at ?? ""}: ${u.message}` });
    } catch (e) {
      findings.push({ severity: "stop", source: "approvals", message: (e as Error).message });
    }
    try {
      const base = confirmedFacts(project).base;
      const layout = projectLayout(project);
      if (base && layout.mode === "committed") {
        for (const c of detectCollisions(docsDirOf(project), baseAddedDocs(project, base, layout.docs))) {
          findings.push({ severity: "stop", source: "ids", message: `${c.id} is also a different document on ${base} (R39); ${c.action === "renumber-local" ? "the newer, unapproved one is renumbered after the user confirms" : "this one is approved and keeps its number, so the user decides what happens to the other"}`, file: c.path });
        }
      }
    } catch (e) {
      findings.push({ severity: "note", source: "ids", message: `the id check against the base branch could not run: ${(e as Error).message.split("\n")[0]}` });
    }
  }

  // 5. The shipped pack: cards, Lead messages, templates.
  for (const c of checkContent(PACKAGE_ROOT)) findings.push({ severity: "stop", source: "content", message: c.message, file: c.file });

  // `--verify-approvals`: only what the documents say (approvals, and what is stale downstream); no host, install or pack checks.
  if (values["verify-approvals"]) findings.splice(0, findings.length, ...findings.filter((f) => ["approvals", "documents", "downstream"].includes(f.source)));
  const refused = findings.some((f) => f.severity === "stop");
  // `level` is the weakest host's, so a script that reads it never sees "enforced" while one host is not.
  const level = levels.length === 0 || levels.some((l) => l.level === "not enforced") ? "not enforced" : levels.some((l) => l.level === "partly enforced") ? "partly enforced" : "enforced";
  if (values.json) io.out(JSON.stringify({ ok: !refused, level, hosts: levels, findings }, null, 2));
  else {
    io.out(values["verify-approvals"] ? "doctor --verify-approvals" : `doctor (${levels.map((l) => `${l.host}: ${l.level}`).join(", ") || "no host"})`);
    // A "note" is information (for example, what a fresh setup still waits for), so it is not printed as a problem.
    for (const f of findings) io.out(`  ${f.severity === "note" ? "info" : f.severity}: [${f.source}] ${f.message}${f.file ? ` (${f.file})` : ""}`);
    if (!refused) io.out("doctor: ok");
  }
  return refused ? 1 : 0;
};

import { loadTeamConfig } from "../config/index.ts";
function loadTeamConfigSafe(dir: string): TeamConfig {
  return loadTeamConfig(dir);
}
