// `check`, `reindex`, `approval-view`, `question add`, `pr-doc`. (`usage` is in usage.ts.)
import { runUpgrade } from "./upgrade.ts";
import { scriptProtectionIssues, scriptTargets } from "../gates/check-scripts.ts";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { withLock } from "../core/lock.ts";
import { readJson } from "../core/json-file.ts";
import { runCheck, CheckError, type CheckResult } from "../gates/check.ts";
import { isPreExisting, PRE_EXISTING_NOTE } from "../gates/baseline.ts";
import { runSecretScanCheck } from "../gates/secret-scan-run.ts";
import { describeFlags } from "../gates/injection.ts";
import { falsePositiveViews } from "../gates/secret-rules.ts";
import { scanFiles } from "../gates/secret-scan.ts";
import { stagedFiles } from "../git/git.ts";
import { writePrDescription } from "../gates/pr-description.ts";
import {
  addQuestion, allocateId, approvalView, lastShownBody, loadDocuments, recordView, reindex as reindexDocs, renderApprovalView, QUESTIONS_FILE,
} from "../documents/index.ts";
const QUESTION_PRIORITIES_LIST = ["blocker", "high", "normal"] as const;
import type { InitFacts } from "../init/scan.ts";
import { flagsHash, loadTasks, taskEventCommand, type ControlRecord } from "../run/index.ts";
import { DOC_TYPES, type DocType } from "../documents/types.ts";
import { checkControlShape } from "../run/handoff.ts";
import { assumptionHash } from "../run/gating.ts";
import { entryName, flatten } from "../policy/layers.ts";
import { inspectRule } from "../policy/rules.ts";
import { inspectPolicyFile, policyView } from "./policy-add.ts";
import { ruleView } from "./rule.ts";
import { readGovernance, readProjectPolicy, type RemovalRecord } from "./governance.ts";
import { activeRun } from "./run.ts";
import { renderEstimateLines } from "../usage/index.ts";
import { tierEstimates } from "./usage.ts";
import {
  approvalStore, checkSandboxOf, docsDirOf, factsConfirmed, parse, planPath, PLANS_DIR, print, projectDirOf, recordShown, refusal, requireArg, runnerContext, secretSupport, sha256, smsaiHome, UsageError,
  type Handler, type Io,
  packageVersion,
} from "./common.ts";

export const check: Handler = async (args, io) => {
  const dd = args.indexOf("--");
  const own = dd >= 0 ? args.slice(0, dd) : args;
  const command = dd >= 0 ? args.slice(dd + 1) : [];
  const { values } = parse(own, { run: { type: "string" }, id: { type: "string" }, "timeout-ms": { type: "string" }, "secret-scan": { type: "boolean" } });
  if (values["secret-scan"]) {
    // The security review's own secret scan (plan section 8 item 20, R61): scans the staged files and is recorded as a
    // `secret-scan` check run of the current attempt. It runs no command, so nothing follows `--`.
    if (command.length > 0 || values["timeout-ms"]) throw new UsageError("usage: smsai check --secret-scan [--run <id>] [--id <check id>]");
    const project = projectDirOf(values);
    const run = activeRun(project, values.run);
    const runDir = join(project, ".smsai", "runs", run);
    if (!existsSync(runDir)) return print(io, values.json, refusal("check.no-run", `There is no run ${run}.`));
    const id = values.id ?? nextCheckId(runDir);
    // The project's own patterns and the user's false-positive marks apply; a rules file that does not parse stops the scan (R22).
    const sec = secretSupport(io, project);
    const loaded = sec.load();
    if (loaded.problems.length > 0) return print(io, values.json, refusal("check.secret-rules", `The project's secret rules are not valid (${loaded.problems.length} problem(s)); the scan did not run.`, loaded.problems.map((p) => ({ code: "secret-rules", at: p.at, message: p.message }))));
    const staged = stagedFiles(project);
    const marks = sec.marks(scanFiles(project, staged, { userRules: loaded.rules }).findings);
    const code = await withCheckErrors(io, () => printCheck(io, values.json, id, runSecretScanCheck({ projectDir: project, runDir, id, userRules: loaded.rules, falsePositives: marks }), runDir));
    // Each open finding is shown with the command that marks it, and recorded as shown (`approve secret` counts only for that).
    const open = scanFiles(project, staged, { userRules: loaded.rules, falsePositives: marks }).findings;
    const views = falsePositiveViews(open);
    if (views.length > 0) {
      sec.shown(views);
      if (!values.json) for (const v of views) io.out(`  ${v.line}`);
    }
    return code;
  }
  if (command.length === 0) throw new UsageError("usage: smsai check [--run <id>] [--id <check id>] -- <command> [args...] | check --secret-scan [--run <id>] [--id <check id>]");
  const project = projectDirOf(values);
  if (!factsConfirmed(project)) return print(io, values.json, refusal("check.not-initialised", "The project facts are not confirmed, so there is no confirmed command to run. Run `smsai init`."));
  const facts = readJson(join(project, ".smsai", "facts.json")) as InitFacts;
  const line = command.join(" ");
  const known = facts.commands.find((c) => c.value.command === line);
  if (!known) {
    return print(io, values.json, refusal("check.unconfirmed", `"${line}" is not a confirmed project command (facts.json commands).`, facts.commands.map((c) => ({ code: "confirmed", message: c.value.command }))));
  }
  const run = activeRun(project, values.run);
  const ctx = runnerContext(io, project, "smsai check");
  const runDir = join(project, ".smsai", "runs", run);
  if (!existsSync(runDir)) return print(io, values.json, refusal("check.no-run", `There is no run ${run}.`));
  const id = values.id ?? nextCheckId(runDir);
  const home = join(smsaiHome(io), "projects", ctx.projectId, "check-home");
  mkdirSync(home, { recursive: true });
  return withCheckErrors(io, async () => printCheck(io, values.json, id, await runCheck({
    projectDir: known.value.cwd ? join(project, known.value.cwd) : project, runDir, id, command, home,
    sandbox: checkSandboxOf(project, home, known.value.network === true),
    ...(values["timeout-ms"] ? { timeoutMs: Number(values["timeout-ms"]) } : {}),
  }), runDir));
};

function nextCheckId(runDir: string): string {
  const checksDir = join(runDir, "checks");
  mkdirSync(checksDir, { recursive: true });
  const n = readdirSync(checksDir).filter((f) => f.endsWith(".json")).length + 1;
  return `chk-${String(n).padStart(3, "0")}`;
}

/** Prints a check run; the staged tree it ran on is shown so a reviewer can name it in a clearance without running git. */
export function printCheck(io: Io, json: boolean | undefined, id: string, r: CheckResult, runDir: string): number {
  const rec = r.record;
  const preExisting = rec.exitCode !== 0 && !rec.timedOut && !rec.spawnError && isPreExisting(runDir, rec.argv);
  const result = { ok: rec.exitCode === 0 && !rec.timedOut && !rec.spawnError, ...(preExisting ? { preExisting: true } : {}), id, exitCode: rec.exitCode, timedOut: rec.timedOut, truncated: rec.truncated, output: rec.outputPath, ...(rec.treeHash ? { treeHash: rec.treeHash } : {}), ...(rec.sandbox ? { sandbox: rec.sandbox } : {}) };
  if (json) io.out(JSON.stringify({ ...result, tail: r.tail }, null, 2));
  else {
    io.out(`check ${id}: ${result.ok ? "passed" : rec.spawnError ? `could not start (${rec.spawnError})` : rec.timedOut ? "timed out" : `failed, exit code ${rec.exitCode}${preExisting ? ` (${PRE_EXISTING_NOTE})` : ""}`}`);
    if (rec.treeHash) io.out(`  staged tree: ${rec.treeHash}`);
    if (rec.sandbox?.level === "not sandboxed") io.out(`  not sandboxed: ${rec.sandbox.reason ?? "unknown reason"}`);
    if (r.tail) io.out(r.tail);
  }
  return result.ok ? 0 : 1;
}

async function withCheckErrors(io: Io, f: () => number | Promise<number>): Promise<number> {
  try {
    return await f();
  } catch (e) {
    if (e instanceof CheckError) {
      io.err(`error: ${e.message}`);
      return 1;
    }
    throw e;
  }
}

export const reindex: Handler = (args, io) => {
  const { values } = parse(args, {});
  const project = projectDirOf(values);
  const r = withLock(join(project, ".smsai"), { command: "smsai reindex" }, () => reindexDocs(docsDirOf(project)));
  if (values.json) io.out(JSON.stringify(r, null, 2));
  else {
    for (const f of r.written) io.out(`wrote ${f}`);
    for (const u of r.unreadable) io.out(`unreadable: ${u.path}: ${u.error}`);
    if (r.written.length === 0) io.out("no documents to index");
  }
  return r.unreadable.length === 0 ? 0 : 1;
};

export const approvalViewCmd: Handler = (args, io) => {
  const { values, positionals } = parse(args, { record: { type: "string" }, tier: { type: "string" }, text: { type: "string" } });
  const project = projectDirOf(values);
  const smsaiDir = join(project, ".smsai");
  const first = requireArg(positionals[0], "document id, path, `plan <task>` (text in --text or on stdin) or `flags <attempt> --record <f>`");
  const now = new Date();
  if (first === "plan") {
    const task = requireArg(positionals[1], "task id");
    // `--text` is how the Lead passes the plan: Claude Code runs a command with a heredoc inside the sandbox, where the runner
    // cannot write `.smsai/` (m1/smoke, 2026-12-18), while one simple command with a quoted multi-line argument runs outside it.
    // Standard input stays for a person in a terminal and for scripts.
    const text = values.text ?? (io.stdin ? io.stdin() : "");
    if (text.trim() === "") throw new UsageError(values.text !== undefined ? "the plan text in --text was empty" : "the plan text is read from --text or standard input and was empty");
    const h = sha256(text);
    // The runner keeps the plan it shows, named by its hash: agents cannot write `.smsai/`, and a file elsewhere dirties the tree.
    withLock(smsaiDir, { command: "smsai approval-view" }, () => {
      mkdirSync(join(project, PLANS_DIR), { recursive: true });
      writeFileSync(planPath(project, h), text);
      recordShown(io, project, { subject: "plan", ref: task, sha256: h }, now);
    });
    // Showing the plan is what moves a task from planning to waiting for approval (plan sections 2 and 3). Only a task that is
    // planning moves: a plan shown again, or a re-plan after a stop, leaves the status as it is.
    const t = loadTasks(smsaiDir).tasks.find((x) => x.id === task);
    if (t?.status === "planning") taskEventCommand(runnerContext(io, project, "smsai approval-view"), task, "plan-presented");
    io.out(`Approval view: plan of ${task}\nPlan hash (sha256): ${h}\n\n${text.trimEnd()}\n`);
    // The runner's own estimate per stage (plan section 9 item 4), printed after the plan text and outside its hash.
    if (values.tier) {
      const rows = tierEstimates(project, values.tier);
      if (!rows) throw new UsageError(`unknown tier "${values.tier}"`);
      io.out(renderEstimateLines(values.tier, rows).join("\n") + "\n");
    }
    return 0;
  }
  if (first === "flags") {
    const attempt = requireArg(positionals[1], "attempt id");
    const rec = readJson(resolve(project, requireArg(values.record, "--record <handoff record>"))) as ControlRecord;
    if (checkControlShape(rec).length > 0 || rec.attempt !== attempt) throw new UsageError(`the record is not a handoff record of attempt ${attempt}`);
    const h = flagsHash(rec.injection_flags);
    withLock(smsaiDir, { command: "smsai approval-view" }, () => recordShown(io, project, { subject: "flags", ref: attempt, sha256: h }, now));
    io.out(`Approval view: injection flags of ${attempt}\nFlags hash (sha256): ${h}\n`);
    for (const f of describeFlags(project, rec)) io.out(`  ${f.text}`);
    return 0;
  }
  // The upgrade view without the ask-list dialog: `smsai upgrade` without --hash shows the same, but it starts with
  // `smsai upgrade`, so the host asks for it too. This never applies anything: approval-view takes no --hash.
  if (first === "upgrade") {
    if (positionals.length > 1) throw new UsageError("approval-view upgrade takes no other arguments");
    return runUpgrade([...(values.project ? ["--project", values.project] : []), ...(values.json ? ["--json"] : [])], io, packageVersion());
  }
  if (/^R-[0-9a-f]{8}$/.test(first)) return requestView(io, project, first, values.json, now);
  const docsDir = docsDirOf(project);
  const doc = loadDocuments(docsDir).docs.find((d) => d.id === first);
  const path = doc?.path ?? resolve(project, first);
  if (!doc && existsSync(path) && /\.json$/i.test(path)) return policyFileView(io, project, path, first, values.json, now);
  if (!doc && existsSync(path) && /\.md$/i.test(path)) {
    const rv = ruleFileView(io, path, first, values.json);
    if (rv !== null) return rv;
  }
  if (!existsSync(path)) return print(io, values.json, refusal("view.unknown", `There is no document ${first}.`));
  const out = withLock(smsaiDir, { command: "smsai approval-view" }, () => {
    const relPath = relative(project, path).split("\\").join("/");
    const view = approvalView(path, doc ? lastShownBody(smsaiDir, doc.id) : undefined, { relPath, hash: assumptionHash, accepted: (ref, sha256) => approvalStore(io, project).isApproved({ subject: "assumption", ref, sha256, task: "" }) }, project); // the store matches subject, ref and hash
    recordView(smsaiDir, view, now.toISOString());
    // Each assumption shown is recorded at its hash, so the user's acceptance counts only for what was on screen (R45).
    for (const a of view.assumptions) if (a.ref && a.hash) recordShown(io, project, { subject: "assumption", ref: a.ref, sha256: a.hash }, now);
    return view;
  });
  io.out(values.json ? JSON.stringify(out, null, 2) : renderApprovalView(out).trimEnd());
  return 0;
};

/** A policy file the user may add: every entry, its strength and reason; each allow is shown at its request hash (`approve request` needs that). */
function policyFileView(io: Io, project: string, path: string, given: string, json: boolean | undefined, now: Date): number {
  const insp = inspectPolicyFile(path);
  if ("problems" in insp) return print(io, json, refusal("view.policy-refused", "The policy cannot be added.", insp.problems.map((m) => ({ code: "info", message: m }))));
  const entries = flatten(insp.policy);
  withLock(join(project, ".smsai"), { command: "smsai approval-view" }, () => {
    for (const e of entries) if (e.loosens) recordShown(io, project, { subject: "request", ref: e.id, sha256: e.hash }, now);
  });
  const lines = policyView(entries, insp.sha256);
  io.out(json ? JSON.stringify({ file: given, hash: insp.sha256, entries }, null, 2) : [`Approval view: policy file ${given}`, ...lines].join("\n"));
  return 0;
}

/** A rule file: what it is, what it applies to, and what it cannot do. Null when the file is not a rule (the caller shows it as a document). */
function ruleFileView(io: Io, path: string, given: string, json: boolean | undefined): number | null {
  const insp = inspectRule(readFileSync(path), given);
  if (!insp.rule) return null;
  const lines = ruleView(insp.rule, insp.rule.roles, insp.rule.stages, insp.notices);
  io.out(json ? JSON.stringify({ file: given, rule: { ...insp.rule, body: undefined }, notices: insp.notices }, null, 2) : [`Approval view: rule ${given}`, ...lines].join("\n"));
  return 0;
}

/** A request already in the project (an allow from `policy add`, or a deny removal): shown at its hash, so `approve request` can follow. */
function requestView(io: Io, project: string, id: string, json: boolean | undefined, now: Date): number {
  const entry = flatten(readProjectPolicy(project)).find((e) => e.loosens && e.id === id);
  const removal = readGovernance(project).items.find((i): i is RemovalRecord => i.kind === "policy-removal" && i.id === id);
  if (!entry && !removal) return print(io, json, refusal("view.unknown", `There is no pending request ${id}. \`smsai policy requests\` lists them.`));
  const hash = entry ? entry.hash : removal!.hash;
  withLock(join(project, ".smsai"), { command: "smsai approval-view" }, () => recordShown(io, project, { subject: "request", ref: id, sha256: hash }, now));
  const what = entry ? `${entryName(entry)}: ${entry.value} (reason: ${entry.reason}); loosens, applies for you only after you approve it` : `stop the ${entryName({ section: removal!.section ?? "deny", list: removal!.list })} entry "${removal!.value}" applying to you; loosens, the entry stays for everyone else`;
  // A check command's approval also pins the scripts it runs (plan item 10): show them, so the user sees what is pinned.
  const command = entry && entry.section === "check_commands" ? (entry.raw as { command?: unknown }).command : undefined;
  const scripts = typeof command === "string" ? scriptTargets(project, command) : null;
  const scriptLines = scripts === null ? "" : scripts.length === 0 ? "\nScripts pinned: none (the command names no script file)" : `\nScripts pinned (a later change refuses the check's gate):\n${scripts.map((t) => `  ${t.path}: ${t.sha256 ?? "missing"}`).join("\n")}`;
  const issues = typeof command === "string" ? scriptProtectionIssues(project, command) : [];
  const issueLines = issues.length === 0 ? "" : `\nRefused by the core protections, so it cannot be approved:\n${issues.map((i) => `  ${i.path} runs "${i.segment}": ${i.message}`).join("\n")}`;
  io.out(json ? JSON.stringify({ id, hash, what, ...(scripts ? { scripts } : {}), ...(issues.length ? { refused: issues } : {}) }, null, 2) : `Approval view: request ${id}\n${what}${scriptLines}${issueLines}\nHash (sha256): ${hash}\nApprove with: smsai approve request ${id} --hash ${hash}`);
  return 0;
}

/** `smsai next-id <TYPE>`: the runner allocates every document number (plan section 3, ids); agents never pick one. */
export const nextId: Handler = (args, io) => {
  const { values, positionals } = parse(args, {});
  const type = requireArg(positionals[0], `document type (${DOC_TYPES.join(", ")})`);
  if (!(DOC_TYPES as readonly string[]).includes(type)) throw new UsageError(`the document type must be one of ${DOC_TYPES.join(", ")}, not "${type}"`);
  const project = projectDirOf(values);
  const id = allocateId(docsDirOf(project), join(project, ".smsai"), type as DocType, { command: "smsai next-id" });
  io.out(values.json ? JSON.stringify({ id }) : id);
  return 0;
};

export const question: Handler = (args, io) => {
  if (args[0] !== "add") throw new UsageError("usage: smsai question add <text> [--priority blocker|high|normal] [--blocks a,b] [--by <agent>]");
  const { values, positionals } = parse(args.slice(1), { priority: { type: "string" }, blocks: { type: "string" }, by: { type: "string" } });
  const project = projectDirOf(values);
  const priority = (values.priority ?? "normal") as (typeof QUESTION_PRIORITIES_LIST)[number];
  if (!QUESTION_PRIORITIES_LIST.includes(priority)) throw new UsageError(`--priority must be one of ${QUESTION_PRIORITIES_LIST.join(", ")}`);
  const q = withLock(join(project, ".smsai"), { command: "smsai question add" }, () =>
    addQuestion(join(docsDirOf(project), QUESTIONS_FILE), {
      text: positionals.join(" "), priority, ...(values.blocks ? { blocks: values.blocks.split(",").filter(Boolean) } : {}), ...(values.by ? { raisedBy: values.by } : {}),
    }));
  io.out(values.json ? JSON.stringify(q, null, 2) : `${q.id} added (${q.priority})`);
  return 0;
};

export const prDoc: Handler = (args, io) => {
  const { values } = parse(args, {
    title: { type: "string" }, summary: { type: "string" }, test: { type: "string" }, base: { type: "string" }, ticket: { type: "string" },
    notes: { type: "string" }, type: { type: "string", multiple: true }, output: { type: "string" },
  });
  const project = projectDirOf(values);
  const r = writePrDescription({
    repo: project, title: requireArg(values.title, "--title"), summary: requireArg(values.summary, "--summary"), howToTest: requireArg(values.test, "--test"),
    base: requireArg(values.base, "--base <branch>"),
    ...(values.ticket ? { ticket: values.ticket } : {}), ...(values.notes ? { notes: values.notes } : {}),
    ...(values.type ? { typeOfChange: values.type } : {}), ...(values.output ? { outputPath: values.output } : {}),
  });
  io.out(values.json ? JSON.stringify(r, null, 2) : `wrote ${r.path} (${r.fileCount} file(s); template: ${r.templateUsed ?? "default"})`);
  for (const w of r.warnings) io.out(`  warning: ${w}`);
  return 0;
};
