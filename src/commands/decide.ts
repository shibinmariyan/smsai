// Decision commands: `approve`, `skip`, `accept` (plan section 8, item 17). They are on the host's ask list and never
// allowed, and each carries the decision in its own arguments. An approval counts only for a hash whose view was shown first.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseDocument } from "../docs/frontmatter.ts";
import { appendEvent } from "../core/audit-log.ts";
import { TIER_NAMES } from "../config/team.ts";
import { loadDocuments, parseId, staleApprovals, wasShown, writeApproval, writeReapproval } from "../documents/index.ts";
import { assumptionHash } from "../run/gating.ts";
import { resolveInside, safeRelative } from "../run/inputs.ts";
import { loadLedger } from "../run/attempts.ts";
import { runIdFor } from "../run/index.ts";
import { acceptCurrentRecords, acceptTask, skipStage, withRunner, loadTasks } from "../run/index.ts";
import {
  addApprovalRecord, approvalRecords, cliMessage, docsDirOf, FULL_HASH, parse, print, projectDirOf, refusal, requireArg, runnerContext, UsageError, userName,
  wasShownRecord, type Handler,
} from "./common.ts";
import { activeRun } from "./run.ts";
import { readGovernance, readProjectPolicy, type RemovalRecord } from "./governance.ts";
import { entryName, flatten } from "../policy/layers.ts";
import { FALSE_POSITIVE_SUBJECT } from "../gates/secret-rules.ts";
import { CHECK_SCRIPTS_SUBJECT, scriptProtectionIssues, scriptTargets, scriptsHash } from "../gates/check-scripts.ts";

export const approve: Handler = (args, io) => {
  const { values, positionals } = parse(args, { hash: { type: "string" }, tier: { type: "string" } });
  const project = projectDirOf(values);
  const hash = requireArg(values.hash, "--hash <full sha256>");
  if (!FULL_HASH.test(hash)) throw new UsageError("--hash must be a full SHA-256 in hex");
  const [first, second] = positionals;
  if (values.tier !== undefined && first !== "plan") throw new UsageError("--tier belongs to `approve plan <task>`");
  // The tier is part of what the user approves (plan section 3, K3): every plan approval names it.
  if (first === "plan" && values.tier === undefined) throw new UsageError(`approve plan needs --tier <${TIER_NAMES.join("|")}>: the tier is part of what you approve`);
  if (values.tier !== undefined && !(TIER_NAMES as readonly string[]).includes(values.tier)) throw new UsageError(`--tier must be one of ${TIER_NAMES.join(", ")}`);
  const ctx = runnerContext(io, project, "smsai approve");
  const notShown = (what: string): ReturnType<typeof refusal> =>
    refusal("approve.not-shown", `${what} was never shown at this hash. Run \`smsai approval-view\` first; an approval counts only for a view the runner printed.`);

  if (first === "plan" || first === "flags") {
    const ref = requireArg(second, first === "plan" ? "task id" : "attempt id");
    if (!wasShownRecord(io, project, first, ref, hash)) {
      const moved = approvalViewPolicyMoved(io, project, first, ref, hash);
      return print(io, values.json, moved ? refusal("approve.policy-changed", `The policy changed after the ${first} of ${ref} was shown. Show it again with \`smsai approval-view\`; an approval counts only for the policy it was shown under.`) : notShown(`The ${first} of ${ref}`));
    }
    // An approval is used once (R45): a plan the run already started with, or applied in a re-plan, is not approved a second time.
    if (first === "plan" && planAlreadyUsed(project, ref, hash)) {
      return print(io, values.json, refusal("approve.replayed", `The plan of ${ref} at ${hash.slice(0, 12)} was already used by its run. An approval counts once; a changed plan needs its own view and approval.`));
    }
    const r = withRunner(ctx, (rt) => {
      const task = first === "plan" ? ref : loadTasks(rt.smsaiDir).tasks.find((t) => t.run !== undefined && ["running", "waiting for user"].includes(t.status))?.id ?? "";
      addApprovalRecord(io, project, { subject: first, ref, sha256: hash, task, ...(first === "plan" && values.tier ? { tier: values.tier } : {}), ...(task ? { run: `run-${task}` } : {}) }, rt.now);
      appendEvent(rt.smsaiDir, rt.lock, { event: "approval.record", ...(task ? { task } : {}), detail: { subject: first, ref, hash: hash.slice(0, 16), by: userName(io), ...(first === "plan" && values.tier ? { tier: values.tier } : {}) } }, rt.now);
      return { ok: true as const, message: cliMessage("approve.recorded", `Approved ${first} ${ref} at ${hash.slice(0, 12)}${first === "plan" && values.tier ? ` for the ${values.tier} tier` : ""}.`) };
    });
    return print(io, values.json, r);
  }

  if (first === "request") return approveRequest(io, project, requireArg(second, "request id (R-xxxxxxxx)"), hash, values.json);
  if (first === CHECK_SCRIPTS_SUBJECT) return approveCheckScripts(io, project, requireArg(second, "`<run>:<entry id>`"), hash, values.json);
  if (first === "secret") return approveSecret(io, project, requireArg(second, "`<file>:<line>`"), hash, values.json);
  if (first === "assumption") return approveAssumption(io, project, requireArg(second, "`<document path>#<A-id>`"), hash, values.json);

  const id = requireArg(first, "document id, `plan <task>`, `flags <attempt>`, `assumption <path>#<A-id>`, `request <R-id>` or `check-scripts <run>:<entry id>`");
  if (!parseId(id)) throw new UsageError(`${id} is not a document id (BRD-000123), nor plan or flags`);
  const doc = loadDocuments(docsDirOf(project)).docs.find((d) => d.id === id);
  if (!doc) return print(io, values.json, refusal("approve.unknown-doc", `There is no document ${id}.`));
  if (doc.bodyHash !== hash) return print(io, values.json, refusal("approve.hash-mismatch", `${id} now has hash ${doc.bodyHash}, not ${hash}; show it again.`, [{ code: "hash", at: doc.path, message: "the document changed" }]));
  if (!wasShown(join(project, ".smsai"), id, hash)) return print(io, values.json, notShown(id));
  // An approved document that is stale because what it is built on was superseded: the user re-approves it at its own hash (E3, R32).
  if (doc.approved && doc.approved.hash === doc.bodyHash) {
    const stale = staleApprovals(loadDocuments(docsDirOf(project)).docs).filter((s) => s.id === id && s.kind === "parent-superseded");
    if (stale.length > 0) {
      const open = stale.filter((s) => s.action === "re-approve");
      if (open.length === 0) return print(io, values.json, refusal("approve.not-reapprovable", `${id} is stale but is not approved work to re-approve.`, stale.map((s) => ({ code: s.action, at: doc.path, message: s.reason }))));
      const rr = withRunner(ctx, (rt) => {
        try {
          for (const s of open) writeReapproval(doc.path, s.parent!, s.supersededBy!, { by: userName(io), at: rt.now.toISOString() }, hash);
        } catch (e) {
          return { ok: false as const, message: cliMessage("approve.refused", (e as Error).message), problems: [] };
        }
        appendEvent(rt.smsaiDir, rt.lock, { event: "approval.record", detail: { subject: "document-reapproval", ref: id, hash: hash.slice(0, 16), by: userName(io), parents: open.map((s) => s.parent).join(",") } }, rt.now);
        return { ok: true as const, message: cliMessage("approve.reapproved", `Re-approved ${id} at ${hash.slice(0, 12)} against ${open.map((s) => `${s.supersededBy} (replacing ${s.parent})`).join(", ")}.`) };
      });
      return print(io, values.json, rr);
    }
  }
  const r = withRunner(ctx, (rt) => {
    try {
      writeApproval(doc.path, { by: userName(io), at: rt.now.toISOString() }, hash);
    } catch (e) {
      return { ok: false as const, message: cliMessage("approve.refused", (e as Error).message), problems: [] };
    }
    appendEvent(rt.smsaiDir, rt.lock, { event: "approval.record", detail: { subject: "document", ref: id, hash: hash.slice(0, 16), by: userName(io) } }, rt.now);
    return { ok: true as const, message: cliMessage("approve.recorded", `Approved ${id} at ${hash.slice(0, 12)}.`) };
  });
  return print(io, values.json, r);
};

/** A view of this subject at this hash exists but was shown under another policy (R45). */
function approvalViewPolicyMoved(io: Parameters<Handler>[1], project: string, subject: string, ref: string, hash: string): boolean {
  return approvalRecords(io, project).shown.some((s) => s.subject === subject && s.ref === ref && s.sha256 === hash);
}

/** Did the run of this task start with this plan, or apply it in a re-plan? */
function planAlreadyUsed(project: string, task: string, hash: string): boolean {
  const dir = join(project, ".smsai", "runs", runIdFor(task));
  if (!existsSync(dir)) return false;
  try {
    const l = loadLedger(dir);
    return l.plan_hash === hash || (l.replans ?? []).some((r) => r.plan_hash === hash);
  } catch {
    return false;
  }
}

/**
 * The user approves one policy request for themselves (plan section 8, item 12): an allow added from the chat, or the removal
 * of a deny. The approval is pinned to the request's hash and counts only for a view that was shown at that hash.
 */
function approveRequest(io: Parameters<Handler>[1], project: string, id: string, hash: string, json: boolean | undefined): number {
  if (!/^R-[0-9a-f]{8}$/.test(id)) throw new UsageError(`${id} is not a request id (R-xxxxxxxx); \`smsai policy requests\` lists them`);
  const entry = flatten(readProjectPolicy(project)).find((e) => e.loosens && e.id === id);
  const removal = readGovernance(project).items.find((i): i is RemovalRecord => i.kind === "policy-removal" && i.id === id);
  const found = entry ? { hash: entry.hash, what: `${entryName(entry)}: ${entry.value}` } : removal ? { hash: removal.hash, what: `remove ${entryName({ section: removal.section ?? "deny", list: removal.list })}: ${removal.value}` } : null;
  if (!found) return print(io, json, refusal("approve.unknown-request", `There is no pending request ${id}. \`smsai policy requests\` lists them.`));
  if (found.hash !== hash) return print(io, json, refusal("approve.hash-mismatch", `${id} has hash ${found.hash}, not ${hash}; show it again with \`smsai approval-view ${id}\`.`));
  if (!wasShownRecord(io, project, "request", id, hash)) {
    return print(io, json, refusal("approve.not-shown", `${id} was never shown at this hash. Run \`smsai approval-view ${id}\` first; an approval counts only for a view the runner printed.`));
  }
  // Plan item 10: a check command whose scripts run a command the core protections refuse is not approved.
  const checkCmd = entry && entry.section === "check_commands" ? (entry.raw as { command?: unknown }).command : undefined;
  const inScript = typeof checkCmd === "string" ? scriptProtectionIssues(project, checkCmd)[0] : undefined;
  if (inScript) return print(io, json, refusal("approve.check-script-protected", `${id} is not approved: ${inScript.path} runs "${inScript.segment}", which the core protections refuse (${inScript.message}).`));
  const r = withRunner(runnerContext(io, project, "smsai approve"), (rt) => {
    // A check command's request also pins the scripts it runs now (plan item 10): a later change refuses its gate.
    const command = entry && entry.section === "check_commands" ? (entry.raw as { command?: unknown }).command : undefined;
    const scripts = typeof command === "string" ? scriptsHash(scriptTargets(project, command)) : undefined;
    addApprovalRecord(io, project, { subject: "request", ref: id, sha256: hash, task: "", ...(scripts ? { scripts } : {}) }, rt.now);
    appendEvent(rt.smsaiDir, rt.lock, { event: "approval.record", detail: { subject: "request", ref: id, hash: hash.slice(0, 16), by: userName(io), entry: found.what.slice(0, 200), ...(scripts ? { scripts: scripts.slice(0, 16) } : {}) } }, rt.now);
    return { ok: true as const, message: cliMessage("approve.recorded", `Approved request ${id} (${found.what}) at ${hash.slice(0, 12)}. It applies for you only.`) };
  });
  return print(io, json, r);
}

/**
 * The user accepts changed scripts of one policy check command for one run (plan item 10; decision 2026-12-21). The reference
 * is `<run>:<entry id>` and the hash binds the run, the entry and the scripts (`checkScriptsApprovalHash`); only the hash the
 * gate refusal printed counts, so a script changed again needs another acceptance.
 */
function approveCheckScripts(io: Parameters<Handler>[1], project: string, ref: string, hash: string, json: boolean | undefined): number {
  const m = /^(run-[A-Za-z0-9-]+):(\S+)$/.exec(ref);
  if (!m) throw new UsageError("check scripts are named `<run>:<entry id>`, as the gate refusal prints them");
  if (!wasShownRecord(io, project, CHECK_SCRIPTS_SUBJECT, ref, hash)) {
    return print(io, json, refusal("approve.not-shown", `The scripts of ${ref} were never shown at this hash. The gate refusal shows them; an approval counts only for a view the runner printed.`));
  }
  const run = m[1]!;
  const r = withRunner(runnerContext(io, project, "smsai approve"), (rt) => {
    const task = loadTasks(rt.smsaiDir).tasks.find((t) => t.run === run)?.id ?? "";
    addApprovalRecord(io, project, { subject: CHECK_SCRIPTS_SUBJECT, ref, sha256: hash, task, run }, rt.now);
    appendEvent(rt.smsaiDir, rt.lock, { event: "approval.record", run, ...(task ? { task } : {}), detail: { subject: CHECK_SCRIPTS_SUBJECT, ref: ref.slice(0, 200), hash: hash.slice(0, 16), by: userName(io) } }, rt.now);
    return { ok: true as const, message: cliMessage("approve.recorded", `Accepted the changed scripts of ${ref} at ${hash.slice(0, 12)} for this run. A further change needs another acceptance.`) };
  });
  return print(io, json, r);
}

/**
 * The user marks one secret-scan finding as not a secret (plan section 8 item 16, R22). The reference is `<file>:<line>`; the hash
 * pins it to that file, line and the finding's value (`markHash`), so a changed line is scanned again. It counts only for a view the
 * runner printed (the commit refusal or `check --secret-scan` lists the exact command).
 */
function approveSecret(io: Parameters<Handler>[1], project: string, ref: string, hash: string, json: boolean | undefined): number {
  const at = ref.lastIndexOf(":");
  const path = at > 0 ? safeRelative(ref.slice(0, at)) : null;
  const line = at > 0 ? Number(ref.slice(at + 1)) : NaN;
  if (!path || !Number.isInteger(line) || line < 1) throw new UsageError("a finding is named `<project-relative file>:<line>`, as the commit refusal or `smsai check --secret-scan` prints it");
  if (!wasShownRecord(io, project, FALSE_POSITIVE_SUBJECT, `${path}:${line}`, hash)) {
    return print(io, json, refusal("approve.not-shown", `${path}:${line} was never shown at this hash. A finding is shown by the commit refusal or by \`smsai check --secret-scan\`; an approval counts only for a view the runner printed.`));
  }
  const r = withRunner(runnerContext(io, project, "smsai approve"), (rt) => {
    const task = loadTasks(rt.smsaiDir).tasks.find((t) => t.run !== undefined && ["running", "waiting for user", "waiting for acceptance"].includes(t.status))?.id ?? "";
    addApprovalRecord(io, project, { subject: FALSE_POSITIVE_SUBJECT, ref: `${path}:${line}`, sha256: hash, task, ...(task ? { run: `run-${task}` } : {}) }, rt.now);
    appendEvent(rt.smsaiDir, rt.lock, { event: "approval.record", ...(task ? { task } : {}), detail: { subject: FALSE_POSITIVE_SUBJECT, ref: `${path}:${line}`.slice(0, 200), hash: hash.slice(0, 16), by: userName(io) } }, rt.now);
    return { ok: true as const, message: cliMessage("approve.recorded", `Marked ${path}:${line} as not a secret at ${hash.slice(0, 12)}. It holds only while that line is unchanged.`) };
  });
  return print(io, json, r);
}

/**
 * The user accepts one assumption of a document as stated (R61, plan section 3). Pinned to the assumption's words (`assumptionHash`):
 * an edit to the assumption voids the acceptance, and only a hash `approval-view <document>` printed counts.
 */
function approveAssumption(io: Parameters<Handler>[1], project: string, ref: string, hash: string, json: boolean | undefined): number {
  const at = ref.lastIndexOf("#");
  const path = at > 0 ? safeRelative(ref.slice(0, at)) : null;
  const aid = at > 0 ? ref.slice(at + 1) : "";
  if (!path || !/^A-\d{3,}$/.test(aid)) throw new UsageError("an assumption is named `<project-relative document path>#A-nnn`, as `smsai approval-view <document>` prints it");
  const real = resolveInside(project, path);
  if (!real) return print(io, json, refusal("approve.unknown-assumption", `There is no document ${path}.`));
  let meta: Record<string, unknown>;
  try {
    meta = parseDocument(readFileSync(real, "utf8"), path).meta;
  } catch {
    return print(io, json, refusal("approve.unknown-assumption", `${path} has no readable front matter, so it has no assumptions.`));
  }
  const found = (Array.isArray(meta["assumptions"]) ? (meta["assumptions"] as Array<Record<string, unknown>>) : []).find((a) => a && a["id"] === aid);
  if (!found) return print(io, json, refusal("approve.unknown-assumption", `${path} has no assumption ${aid}.`));
  const str = (k: string): string => (typeof found[k] === "string" ? (found[k] as string) : "");
  const current = assumptionHash({ id: aid, text: str("text"), affects: str("affects"), confirm: str("confirm") });
  if (current !== hash) return print(io, json, refusal("approve.hash-mismatch", `${ref} now has hash ${current}, not ${hash}; the assumption changed. Show it again with \`smsai approval-view ${path}\`.`));
  if (!wasShownRecord(io, project, "assumption", ref, hash)) {
    return print(io, json, refusal("approve.not-shown", `${ref} was never shown at this hash. Run \`smsai approval-view ${path}\` first; an approval counts only for a view the runner printed.`));
  }
  const r = withRunner(runnerContext(io, project, "smsai approve"), (rt) => {
    const task = loadTasks(rt.smsaiDir).tasks.find((t) => t.run !== undefined && ["running", "waiting for user"].includes(t.status))?.id ?? "";
    addApprovalRecord(io, project, { subject: "assumption", ref, sha256: hash, task, ...(task ? { run: `run-${task}` } : {}) }, rt.now);
    appendEvent(rt.smsaiDir, rt.lock, { event: "approval.record", ...(task ? { task } : {}), detail: { subject: "assumption", ref, hash: hash.slice(0, 16), by: userName(io) } }, rt.now);
    return { ok: true as const, message: cliMessage("approve.recorded", `Accepted assumption ${aid} of ${path} at ${hash.slice(0, 12)}: ${str("text").replace(/\s+/g, " ").slice(0, 100)}`) };
  });
  return print(io, json, r);
}

export const skip: Handler = (args, io) => {
  const { values, positionals } = parse(args, { reason: { type: "string" }, run: { type: "string" } });
  const project = projectDirOf(values);
  const stage = requireArg(positionals[0], "stage name");
  const r = skipStage(runnerContext(io, project, "smsai skip"), activeRun(project, values.run), stage, values.reason ?? "");
  return print(io, values.json, r);
};

export const accept: Handler = (args, io) => {
  const { values, positionals } = parse(args, { reason: { type: "string" } });
  const project = projectDirOf(values);
  const ctx = runnerContext(io, project, "smsai accept");
  if (positionals[0] === "records") return print(io, values.json, acceptCurrentRecords(ctx, requireArg(values.reason, "--reason")));
  return print(io, values.json, acceptTask(ctx, requireArg(positionals[0], "task id or `records`")));
};
