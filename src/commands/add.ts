// `smsai add <path>... [--run <id>]`: stage the open attempt's own changed files (see src/run/stage-files.ts).
import { stageFiles } from "../run/stage-files.ts";
import { activeRun } from "./run.ts";
import { UsageError, parse, print, projectDirOf, runnerContext, type Handler } from "./common.ts";

export const add: Handler = (args, io) => {
  const { values, positionals } = parse(args, { run: { type: "string" } });
  if (positionals.length === 0) throw new UsageError("usage: smsai add <path>... [--run <id>]");
  const project = projectDirOf(values);
  const run = activeRun(project, values.run);
  return print(io, values.json, stageFiles(runnerContext(io, project, "smsai add"), run, positionals));
};
