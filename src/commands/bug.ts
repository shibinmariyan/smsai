// `smsai bug ...` (plan section 3 "Findings and bugs"; R36).
//   new --title t --severity s --step s... --expected e --actual a [--environment e] [--attachments a] [--owner o] [--ticket t] [--by who] [--security]
//                                 file a bug, status new (the Lead for the user, QA or Security for an out-of-scope bug)
//   show <id> | list [--status s]   read-only
//   check                         compare every bug file with the runner's record; adopts new agent-filed bugs
//   event <id> <event> [--of BUG-x] [--note t]   decision (ask list): triage, cannot-reproduce, duplicate, wont-fix, reopen (the user only)
//   set <id> [--priority p] [--ticket t]         decision (ask list): priority and ticket id are the user's
//   fix <id>                      "fix BUG-x": creates a task for the bug tier, linked to the bug (the Lead on the user's request)
//   adopt <id>                    decision (ask list): accept a bug file as it is (for example one a teammate committed)
// Runner statuses (reproduced, in progress, fixed, verified, closed) are not commands: the runner sets them (src/bugs/runner-events.ts).
import { join } from "node:path";
import { addBugTask, adoptBug, applyBugEvent, BugError, createBug, FIXABLE, listBugs, loadBug, reconcileBugs, SEVERITIES, setBugFields, tasksOfBug, USER_EVENTS, type BugEvent, type BugPaths, type Severity } from "../bugs/index.ts";
import { withLock } from "../core/lock.ts";
import { addTask, loadTasks } from "../run/index.ts";
import { UsageError, cliMessage, docsDirOf, parse, print, projectDirOf, refusal, requireArg, runnerContext, type Handler, type Io, type Outcome } from "./common.ts";

const USAGE = "usage: smsai bug new --title <t> --severity <critical|high|medium|low> --step <s>... --expected <e> --actual <a> [--environment <e>] [--attachments <a>] [--owner <o>] [--ticket <t>] [--by <who>] [--security] | show <id> | list [--status <s>] | check | event <id> <event> [--of <BUG id>] [--note <t>] | set <id> [--priority <p>] [--ticket <t>] | fix <id> | adopt <id>";

const OPEN_TASK = (status: string): boolean => status !== "merged / done" && status !== "rejected / aborted";

function refused(io: Io, json: boolean | undefined, e: unknown): number {
  if (e instanceof BugError) return print(io, json, refusal(e.code, e.message));
  throw e;
}

export const bug: Handler = (args, io) => {
  const [sub, ...rest] = args;
  switch (sub) {
    case "new": {
      const { values } = parse(rest, {
        title: { type: "string" }, severity: { type: "string" }, step: { type: "string", multiple: true }, expected: { type: "string" }, actual: { type: "string" },
        environment: { type: "string" }, attachments: { type: "string" }, owner: { type: "string" }, ticket: { type: "string" }, by: { type: "string" }, security: { type: "boolean" },
      });
      const project = projectDirOf(values);
      const paths: BugPaths = { projectDir: project, docsDir: docsDirOf(project) };
      const sev = requireArg(values.severity, "--severity");
      if (!(SEVERITIES as readonly string[]).includes(sev)) throw new UsageError(`--severity must be one of ${SEVERITIES.join(", ")}`);
      try {
        const c = createBug(paths, {
          title: requireArg(values.title, "--title"), severity: sev as Severity, steps: values.step ?? [], expected: requireArg(values.expected, "--expected"),
          actual: requireArg(values.actual, "--actual"), filedBy: values.by ?? "user",
          ...(values.environment ? { environment: values.environment } : {}), ...(values.attachments ? { attachments: values.attachments } : {}),
          ...(values.owner ? { suggestedOwner: values.owner } : {}), ...(values.ticket ? { ticket: values.ticket } : {}), ...(values.security ? { security: true } : {}),
        });
        const where = c.location === "reports" ? "kept local (.smsai/reports, not committed) because reports.security is local" : "in the docs folder";
        const out: Outcome = { ok: true, message: cliMessage("bug.filed", `Bug ${c.id} filed with status new, ${where}. No work starts until the user triages it. Priority is the user's to set.`) };
        if (values.json) io.out(JSON.stringify({ ...out, id: c.id, path: c.path, location: c.location }, null, 2));
        else {
          io.out(out.message.text);
          io.out(`id: ${c.id}`);
          io.out(`path: ${c.path}`);
        }
        return 0;
      } catch (e) {
        return refused(io, values.json, e);
      }
    }
    case "show": {
      const { values, positionals } = parse(rest, {});
      const project = projectDirOf(values);
      const id = requireArg(positionals[0], "bug id");
      const b = loadBug({ projectDir: project, docsDir: docsDirOf(project) }, id);
      if (!b) return print(io, values.json, refusal("bug.unknown", `There is no bug ${id}.`));
      io.out(values.json ? JSON.stringify({ id, path: b.path, meta: b.meta, body: b.body }, null, 2) : `${b.id}  ${b.status}  ${b.title}\n${b.path}`);
      return 0;
    }
    case "list": {
      const { values } = parse(rest, { status: { type: "string" } });
      const project = projectDirOf(values);
      const { bugs, unreadable } = listBugs({ projectDir: project, docsDir: docsDirOf(project) });
      const rows = bugs.filter((b) => !values.status || b.status === values.status);
      if (values.json) io.out(JSON.stringify({ bugs: rows.map((b) => ({ id: b.id, status: b.status, title: b.title, severity: b.meta["severity"], priority: b.meta["priority"] })), unreadable }, null, 2));
      else if (rows.length === 0) io.out("no bugs");
      else for (const b of rows) io.out(`${b.id}  ${b.status}  ${String(b.meta["severity"] ?? "")}  ${b.title}`);
      for (const u of unreadable) io.err(`unreadable: ${u.path}: ${u.error}`);
      return unreadable.length ? 1 : 0;
    }
    case "check": {
      const { values } = parse(rest, {});
      const project = projectDirOf(values);
      const r = reconcileBugs({ projectDir: project, docsDir: docsDirOf(project) });
      if (values.json) io.out(JSON.stringify(r, null, 2));
      else {
        io.out(r.problems.length ? `Bug check: ${r.problems.length} problem(s).` : "Bug check: every bug file matches the runner's record.");
        for (const p of r.problems) io.out(`  ${p.id}: ${p.message}`);
        for (const id of r.adopted) io.out(`  ${id}: registered as new`);
        for (const id of r.repaired) io.out(`  ${id}: completed from the runner's record after an interrupted write`);
      }
      return r.problems.length ? 1 : 0;
    }
    case "event": {
      const { values, positionals } = parse(rest, { of: { type: "string" }, note: { type: "string" } });
      const project = projectDirOf(values);
      const id = requireArg(positionals[0], "bug id");
      const event = requireArg(positionals[1], `event (${USER_EVENTS.join(", ")})`);
      if (!(USER_EVENTS as readonly string[]).includes(event)) throw new UsageError(`the event must be one of ${USER_EVENTS.join(", ")}`);
      try {
        const c = applyBugEvent({ projectDir: project, docsDir: docsDirOf(project) }, id, event as BugEvent, { by: "user", ...(values.of ? { of: values.of } : {}), ...(values.note ? { note: values.note } : {}) });
        return print(io, values.json, { ok: true, message: cliMessage("bug.status", `Bug ${id} is now ${c.to}.`) });
      } catch (e) {
        return refused(io, values.json, e);
      }
    }
    case "set": {
      const { values, positionals } = parse(rest, { priority: { type: "string" }, ticket: { type: "string" } });
      const project = projectDirOf(values);
      const id = requireArg(positionals[0], "bug id");
      if (values.priority === undefined && values.ticket === undefined) throw new UsageError(USAGE);
      try {
        setBugFields({ projectDir: project, docsDir: docsDirOf(project) }, id, { ...(values.priority !== undefined ? { priority: values.priority } : {}), ...(values.ticket !== undefined ? { ticket: values.ticket } : {}) });
        return print(io, values.json, { ok: true, message: cliMessage("bug.set", `Bug ${id} updated.`) });
      } catch (e) {
        return refused(io, values.json, e);
      }
    }
    case "adopt": {
      const { values, positionals } = parse(rest, {});
      const project = projectDirOf(values);
      const id = requireArg(positionals[0], "bug id");
      try {
        const e = adoptBug({ projectDir: project, docsDir: docsDirOf(project) }, id);
        return print(io, values.json, { ok: true, message: cliMessage("bug.adopted", `Bug ${id} accepted as it is (${e.status}).`) });
      } catch (e) {
        return refused(io, values.json, e);
      }
    }
    case "fix": {
      const { values, positionals } = parse(rest, {});
      const project = projectDirOf(values);
      const id = requireArg(positionals[0], "bug id");
      const paths: BugPaths = { projectDir: project, docsDir: docsDirOf(project) };
      const smsaiDir = join(project, ".smsai");
      const b = loadBug(paths, id);
      if (!b) return print(io, values.json, refusal("bug.unknown", `There is no bug ${id}.`));
      if (reconcileBugs(paths).problems.some((p) => p.id === id)) return print(io, values.json, refusal("bug.tampered", `Bug ${id} does not match the runner's record: run \`smsai bug check\`.`));
      const status = loadBug(paths, id)!.status;
      if (!(FIXABLE as readonly string[]).includes(status)) {
        const why = status === "new" ? "It is not triaged: the user triages it first." : `A bug that is ${status} is not fixed by a task.`;
        return print(io, values.json, refusal("bug.not-fixable", `Bug ${id} cannot be fixed now. ${why}`));
      }
      const tasks = loadTasks(smsaiDir).tasks;
      const open = tasksOfBug(smsaiDir, id).map((t) => tasks.find((x) => x.id === t)).find((t) => t && OPEN_TASK(t.status));
      if (open) return print(io, values.json, refusal("bug.has-task", `Bug ${id} already has the open task ${open.id}.`));
      const r = addTask(runnerContext(io, project, "smsai bug fix"), `fix ${id}: ${b.title}`);
      if (!r.ok) return print(io, values.json, r);
      withLock(smsaiDir, { command: "smsai bug fix" }, () => addBugTask(smsaiDir, { bug: id, task: r.task.id, at: new Date().toISOString() }));
      return print(io, values.json, { ok: true, message: cliMessage("bug.fix-task", `Task ${r.task.id} created for ${id}. Propose the bug tier in the work plan.`) }, [`task: ${r.task.id}`, r.message.text]);
    }
    default:
      throw new UsageError(USAGE);
  }
};
