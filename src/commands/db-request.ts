// `smsai db-request <file> | show <id> | --profiles` (plan section 8 item 15; R21). The agent's door to a database read: it
// stores a validated request and ends the stage blocked. It connects to nothing and returns no data; running the read is
// `smsai db-read`, the user's decision. `--profiles` lists the profile NAMES (file names in ~/.smsai/db/) so an agent need
// not read that folder, which holds connection details and credentials (P1); no profile file is opened.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { checkReadRequest, type DbProfile } from "../policy/db-read.ts";
import { requestDbRead, listProfileNames } from "../run/db-request.ts";
import { requestPath, type StoredProfile, type StoredRequest } from "../db/read.ts";
import { runDirOf } from "../run/context.ts";
import { activeRunTask, loadTasks } from "../run/tasks.ts";
import { activeRun } from "./run.ts";
import { UsageError, cliMessage, parse, print, projectDirOf, runnerContext, smsaiHome, type Handler } from "./common.ts";

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** The part of a profile the read policy needs; connection arguments and credentials stay in the file. */
function policyView(home: string, name: string): DbProfile | null {
  if (!NAME_RE.test(name)) return null;
  const file = join(home, "db", `${name}.json`);
  if (!existsSync(file)) return null;
  try {
    const p = JSON.parse(readFileSync(file, "utf8")) as StoredProfile;
    return { name, read_only: p.read_only, ...(p.environment !== undefined ? { environment: p.environment } : {}), ...(p.production !== undefined ? { production: p.production } : {}), ...(p.allow_production_reads !== undefined ? { allow_production_reads: p.allow_production_reads } : {}), ...(p.masked_columns ? { masked_columns: p.masked_columns } : {}) };
  } catch { return null; }
}

export const dbRequest: Handler = (args, io) => {
  const { values, positionals } = parse(args, { run: { type: "string" }, profiles: { type: "boolean" } });
  const project = projectDirOf(values);
  const home = smsaiHome(io);
  if (values.profiles) {
    const names = listProfileNames(join(home, "db"));
    if (values.json) io.out(JSON.stringify({ profiles: names }, null, 2));
    else io.out(names.length === 0 ? "No database profiles are set up. The user creates them in ~/.smsai/db/." : names.join("\n"));
    return 0;
  }
  if (positionals[0] === "show") {
    const id = positionals[1];
    if (!id) throw new UsageError("usage: smsai db-request show <request id> [--run <id>]");
    const active = activeRunTask(loadTasks(join(project, ".smsai")));
    const run = values.run ?? active?.run;
    const file = run && /^Q-\d+$/.test(id) ? requestPath(runDirOf(runnerContext(io, project, "smsai db-request show"), run), id) : null;
    if (!file || !existsSync(file)) return print(io, values.json, { ok: false, message: cliMessage("db-request.show.unknown", `There is no stored read request ${id} in the active run.`) });
    const r = JSON.parse(readFileSync(file, "utf8")) as StoredRequest;
    const check = checkReadRequest(r, policyView(home, r.profile));
    return print(io, values.json, { ok: true, message: cliMessage("db-request.show", `Read request ${r.id} from stage ${r.stage ?? "?"}: profile ${r.profile}, up to ${check.rowLimit} rows.`) }, [
      `  why: ${r.why}`, `  columns: ${r.columns.join(", ")}`, `  query: ${r.query}`,
      ...(check.ok ? ["  The read policy accepts this request."] : check.problems.map((p) => `  the read policy refuses it now: ${p}`)),
      ...check.warnings.map((w) => `  warning: ${w}`),
      `  To approve, the user runs: smsai db-read ${r.id} --query "<the query above>"`,
    ]);
  }
  const file = positionals[0];
  if (!file) throw new UsageError("usage: smsai db-request <draft.json> [--run <id>] | show <id> | --profiles");
  const run = activeRun(project, values.run);
  const r = requestDbRead(runnerContext(io, project, "smsai db-request"), run, { file, loadProfile: (n) => policyView(home, n) });
  return print(io, values.json, r);
};
