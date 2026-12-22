// `smsai db-read <request-id> --query "..."` (plan section 8 items 15 and 17; R21). The user's decision: it is on the host's ask
// list and never allowed. Prints the row count and the result path only: never rows, the profile or credentials.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { appendEvent } from "../core/audit-log.ts";
import { performDbRead, spawnClient, type ClientRunner, type StoredProfile } from "../db/read.ts";
import type { Ok } from "../run/types.ts";
import { runDirOf, withRunner } from "../run/context.ts";
import { activeRunTask, loadTasks } from "../run/tasks.ts";
import { UsageError, cliMessage, parse, print, projectDirOf, runnerContext, smsaiHome, userName, type Handler } from "./common.ts";

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** `~/.smsai/db/<name>.json`; never read from the repository. */
function loadProfile(home: string, name: string): StoredProfile | null {
  if (!NAME_RE.test(name)) return null;
  const file = join(home, "db", `${name}.json`);
  if (!existsSync(file)) return null;
  try {
    const p = JSON.parse(readFileSync(file, "utf8")) as StoredProfile;
    return { ...p, name };
  } catch { return null; }
}

export const makeDbRead = (runClient: ClientRunner): Handler => async (args, io) => {
  const { values, positionals } = parse(args, { request: { type: "string" }, query: { type: "string" } });
  const id = values.request ?? positionals[0];
  if (!id || values.query === undefined) throw new UsageError('usage: smsai db-read <request-id> --query "<the approved query>"');
  const project = projectDirOf(values);
  const home = smsaiHome(io);
  // No active run means no stored request: refuse before anything else is loaded.
  const active = activeRunTask(loadTasks(join(project, ".smsai")));
  if (!active?.run) return print(io, values.json, { ok: false, message: cliMessage("db-read.refused.no-request", `db-read refused: no run is active, so there is no approved read request ${id}.`) });
  const ctx = runnerContext(io, project, "smsai db-read");
  const pre = { run: active.run, task: active.id, runDir: runDirOf(ctx, active.run) };
  const r = await performDbRead({ runDir: pre.runDir, requestId: id, query: values.query, loadProfile: (n) => loadProfile(home, n), runClient });
  const logged = withRunner(ctx, (rt) => {
    appendEvent(rt.smsaiDir, rt.lock, {
      event: r.ok ? "db.read" : "db.read.refused", run: pre.run, task: pre.task,
      detail: r.ok
        ? { request: id, profile: r.profile, query: r.maskedQuery.slice(0, 300), rows: r.rows, approver: userName(io) }
        : { request: id, reason: r.reason, approver: userName(io) },
    }, rt.now);
    return { ok: true, message: cliMessage("db-read.logged", "") } as Ok<object>;
  });
  if (!logged.ok) return print(io, values.json, logged);
  if (!r.ok) return print(io, values.json, { ok: false, message: cliMessage(`db-read.refused.${r.reason}`, `db-read refused (request ${id}): ${r.reason.replace(/-/g, " ")}.`), problems: r.problems.map((m) => ({ code: r.reason, message: m })) });
  return print(io, values.json, { ok: true, message: cliMessage("db-read.done", `db-read: ${r.rows} row(s) written to ${r.path}${r.truncated ? " (cut to the row limit or byte limit)" : ""}. Read only that file; do not quote rows in a handoff.`) }, r.warnings.map((w) => `  warning: ${w}`));
};

export const dbRead: Handler = makeDbRead(spawnClient);
