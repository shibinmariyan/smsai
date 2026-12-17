// `smsai setup`, `sync`, `uninstall` and `doctor` (plan section 7, "Installation and project setup"; R9, R23, R53, R54).
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { loadSmsaiConfig, type TeamConfig } from "../config/index.ts";
import { readJson } from "../core/json-file.ts";
import { verifyLog } from "../core/audit-log.ts";
import { checkContent } from "../content/content.ts";
import { checkDownstream, verifyApprovals } from "../documents/index.ts";
import { claudeCodeAdapter, CLAUDE_CODE, developerWrites } from "../hosts/claude-code/adapter.ts";
import { skippedUserSkills } from "../hosts/claude-code/skills.ts";
import { claudeCodeSettings } from "../hosts/claude-code/settings.ts";
import { checkClaudeCodeSettings } from "../hosts/claude-code/settings-check.ts";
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

export const ADAPTERS = [claudeCodeAdapter];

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
  });
  const project = projectDirOf(values);
  const cfgFile = join(project, ".smsai", "smsai.json");
  const existing = existsSync(cfgFile) ? loadSmsaiConfig(cfgFile) : null;
  const mode = (values.mode ?? existing?.mode ?? "committed") as Mode;
  if (mode !== "committed" && mode !== "local") throw new UsageError(`--mode must be committed or local, not "${mode}"`);
  let hosts = values.hosts ? values.hosts.split(",").map((h) => h.trim()).filter(Boolean) : (existing?.hosts.length ? existing.hosts : [CLAUDE_CODE]);
  hosts = [...new Set([...hosts, ...(values.add ?? [])])].filter((h) => !(values.remove ?? []).includes(h));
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
  const host = values.host ?? CLAUDE_CODE;
  if (host !== CLAUDE_CODE) {
    io.err(`doctor: only --host ${CLAUDE_CODE} exists in M1`);
    return 2;
  }
  const smsaiDir = values["smsai-dir"] ?? join(project, ".smsai");
  const findings: Finding[] = [];
  const lock = readLock(project);

  // 1. Host settings (M0 check). The generated allow rules come from the lock's recorded entries.
  let generatedAllow: string[] | undefined;
  if (values.generated && existsSync(values.generated)) {
    generatedAllow = (readJson(values.generated) as { claude_code?: { allow?: string[] } }).claude_code?.allow ?? [];
  } else if (lock) {
    generatedAllow = lock.entries.filter((e) => e.path.join(".") === "permissions.allow").map((e) => e.value as string);
  }
  const userAllowAtSetup = lock?.jsonFiles.flatMap((j) => j.userAllow ?? []) ?? [];
  const settings = checkClaudeCodeSettings({ projectDir: project, ...(generatedAllow ? { generatedAllow } : {}), userAllowAtSetup });
  for (const f of settings.findings) findings.push({ severity: f.severity, source: "settings", message: `${f.message}${f.rule ? ` [${f.rule}]` : ""}`, ...(f.file ? { file: f.file } : {}) });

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
  if (team) {
    const mode = lock?.mode ?? "committed";
    const devWrites = developerWrites((r) => (existsSync(join(project, r)) ? readFileSync(join(project, r), "utf8") : null));
    const g = claudeCodeSettings({ writablePaths: team.agents.agents.flatMap((a) => a.writable_paths), developerPaths: devWrites.paths, mode });
    if (g.skippedWritable.some((s) => s.path === "**")) {
      if (devWrites.state === "pending") {
        findings.push({ severity: "note", source: "writes", message: `developer writes come from the folders confirmed at init --confirm: ${devWrites.reason}; until then developers have no allowed write path` });
      } else {
        findings.push({ severity: "note", source: "writes", message: `developer writes: ${devWrites.folders.length ? devWrites.folders.join(", ") : "no source folders were confirmed, so developers have no source write path"} (confirmed at init --confirm); IMPL folder ${devWrites.paths.at(-1)}` });
      }
    }
    // Agent paths under `.smsai/` or the workflows folder never get an allow rule, by design (core protections P4 and P6), so
    // they are not reported on every run. Any other path that was skipped still is.
    for (const s of g.skippedWritable.filter((x) => x.path !== "**" && !/core protection P[46]\b/.test(x.reason))) findings.push({ severity: "note", source: "writes", message: `no allow rule for write path ${s.path}: ${s.reason}` });
  }
  if (lock && !lock.blocks.some((b) => b.id === "instructions")) findings.push({ severity: "note", source: "lead", message: `the Lead is not wired: no ${lock.mode === "local" ? "CLAUDE.local.md" : "CLAUDE.md"} block (rerun setup with --consent-instructions)` });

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
  if (values.json) io.out(JSON.stringify({ ok: !refused, level: settings.level, findings }, null, 2));
  else {
    io.out(values["verify-approvals"] ? "doctor --verify-approvals" : `doctor (${host}): ${settings.level}`);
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
