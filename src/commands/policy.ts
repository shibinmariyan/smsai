// `smsai policy check` (M0 command, kept as it was).
import { join, resolve } from "node:path";
import { readJson } from "../core/json-file.ts";
import { checkPolicy } from "../policy/check.ts";
import { parse, projectDirOf, UsageError, type Handler } from "./common.ts";

export const policy: Handler = (args, io) => {
  if (args[0] !== "check") throw new UsageError("usage: smsai policy check [--file <policy.json>]");
  const { values } = parse(args.slice(1), { file: { type: "string" }, "smsai-dir": { type: "string" } });
  const smsaiDir = resolve(values["smsai-dir"] ?? join(projectDirOf(values), ".smsai"));
  const file = resolve(values.file ?? join(smsaiDir, "policy.json"));
  const findings = checkPolicy(readJson(file));
  if (values.json) io.out(JSON.stringify({ file, findings }, null, 2));
  else if (findings.length === 0) io.out(`policy check: ${file}: ok`);
  else {
    io.out(`policy check: ${file}: ${findings.length} refused`);
    for (const f of findings) io.out(`  ${f.at}: ${f.message} [${f.rule}]`);
  }
  return findings.length === 0 ? 0 : 1;
};
