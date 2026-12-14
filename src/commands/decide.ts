// Decision commands: `approve`, `skip`, `accept` (plan section 8, item 17). They are on the host's ask list and never
// allowed, and each carries the decision in its own arguments. An approval counts only for a hash whose view was shown first.
import { join } from "node:path";
import { appendEvent } from "../core/audit-log.ts";
import { loadDocuments, parseId, wasShown, writeApproval } from "../documents/index.ts";
import { acceptCurrentRecords, skipStage, taskEventCommand, withRunner, loadTasks } from "../run/index.ts";
import {
  addApprovalRecord, cliMessage, docsDirOf, FULL_HASH, parse, print, projectDirOf, refusal, requireArg, runnerContext, UsageError, userName,
  wasShownRecord, type Handler,
} from "./common.ts";
import { activeRun } from "./run.ts";

export const approve: Handler = (args, io) => {
  const { values, positionals } = parse(args, { hash: { type: "string" }, grant: { type: "string" } });
  const project = projectDirOf(values);
  if (values.grant !== undefined) {
    io.err("approve: policy requests (`approve R-12 --grant ...`) are not built yet");
    return 2;
  }
  const hash = requireArg(values.hash, "--hash <full sha256>");
  if (!FULL_HASH.test(hash)) throw new UsageError("--hash must be a full SHA-256 in hex");
  const [first, second] = positionals;
  const ctx = runnerContext(io, project, "smsai approve");
  const notShown = (what: string): ReturnType<typeof refusal> =>
    refusal("approve.not-shown", `${what} was never shown at this hash. Run \`smsai approval-view\` first; an approval counts only for a view the runner printed.`);

  if (first === "plan" || first === "flags") {
    const ref = requireArg(second, first === "plan" ? "task id" : "attempt id");
    if (!wasShownRecord(io, project, first, ref, hash)) return print(io, values.json, notShown(`The ${first} of ${ref}`));
    const r = withRunner(ctx, (rt) => {
      const task = first === "plan" ? ref : loadTasks(rt.smsaiDir).tasks.find((t) => t.run !== undefined && ["running", "waiting for user"].includes(t.status))?.id ?? "";
      addApprovalRecord(io, project, { subject: first, ref, sha256: hash, task, ...(task ? { run: `run-${task}` } : {}) }, rt.now);
      appendEvent(rt.smsaiDir, rt.lock, { event: "approval.record", ...(task ? { task } : {}), detail: { subject: first, ref, hash: hash.slice(0, 16), by: userName(io) } }, rt.now);
      return { ok: true as const, message: cliMessage("approve.recorded", `Approved ${first} ${ref} at ${hash.slice(0, 12)}.`) };
    });
    return print(io, values.json, r);
  }

  const id = requireArg(first, "document id, `plan <task>` or `flags <attempt>`");
  if (!parseId(id)) throw new UsageError(`${id} is not a document id (BRD-000123), nor plan or flags`);
  const doc = loadDocuments(docsDirOf(project)).docs.find((d) => d.id === id);
  if (!doc) return print(io, values.json, refusal("approve.unknown-doc", `There is no document ${id}.`));
  if (doc.bodyHash !== hash) return print(io, values.json, refusal("approve.hash-mismatch", `${id} now has hash ${doc.bodyHash}, not ${hash}; show it again.`, [{ code: "hash", at: doc.path, message: "the document changed" }]));
  if (!wasShown(join(project, ".smsai"), id, hash)) return print(io, values.json, notShown(id));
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
  return print(io, values.json, taskEventCommand(ctx, requireArg(positionals[0], "task id or `records`"), "accepted"));
};
