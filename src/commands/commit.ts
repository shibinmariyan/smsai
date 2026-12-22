// `smsai commit` (plan section 2 item 7): the runner's one local commit per task, on the cleared tree. Runner-owned: it is
// not one of the user's decision commands (section 8 item 17), because every condition it needs is checked in code
// and the commit is local. Nothing is pushed.
import { commitTask } from "../run/index.ts";
import { parse, print, projectDirOf, requireArg, runnerContext, type Handler } from "./common.ts";

export const commit: Handler = (args, io) => {
  const { values } = parse(args, {
    title: { type: "string" }, summary: { type: "string" }, test: { type: "string" }, base: { type: "string" },
    ticket: { type: "string" }, notes: { type: "string" }, type: { type: "string", multiple: true },
  });
  const project = projectDirOf(values);
  const r = commitTask(runnerContext(io, project, "smsai commit"), {
    title: requireArg(values.title, "--title"), summary: requireArg(values.summary, "--summary"), howToTest: requireArg(values.test, "--test"),
    ...(values.base ? { base: values.base } : {}), ...(values.ticket ? { ticket: values.ticket } : {}), ...(values.notes ? { notes: values.notes } : {}),
    ...(values.type ? { typeOfChange: values.type } : {}),
  });
  return print(io, values.json, r, r.ok ? [`commit: ${r.sha}`, `tree: ${r.tree}`, ...r.warnings.map((w) => `  warning: ${w}`)] : []);
};
