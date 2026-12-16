// `smsai policy check` (M0 command, kept as it was).
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { loadTeamConfig } from "../config/index.ts";
import { checkRuleOfTwo } from "../gates/rule-of-two.ts";
import { readJson } from "../core/json-file.ts";
import { checkPolicy, type Finding } from "../policy/check.ts";
import { parse, projectDirOf, UsageError, type Handler } from "./common.ts";
import { policyChat } from "./policy-add.ts";

export const policy: Handler = (args, io) => {
  if (["add", "remove", "requests", "explain"].includes(args[0] ?? "")) return policyChat(args, io);
  if (args[0] !== "check") throw new UsageError("usage: smsai policy check [--file <policy.json>] | add <path> --hash <h> | remove <id> | requests | explain <kind> <value>");
  const { values } = parse(args.slice(1), { file: { type: "string" }, "smsai-dir": { type: "string" } });
  const smsaiDir = resolve(values["smsai-dir"] ?? join(projectDirOf(values), ".smsai"));
  const file = resolve(values.file ?? join(smsaiDir, "policy.json"));
  const findings: Finding[] = checkPolicy(readJson(file));
  // R56: no agent holds untrusted outside input, private data and a way to change state or send data out, all at once.
  // Read from the project's agent definitions (`agents.json` beside the policy); a project without them has nothing to check.
  if (existsSync(join(smsaiDir, "agents.json"))) {
    try {
      for (const v of checkRuleOfTwo(loadTeamConfig(smsaiDir).agents.agents)) findings.push({ at: `agents.${v.agent}`, rule: "policy.rule-of-two", message: v.message });
    } catch (e) {
      findings.push({ at: "agents.json", rule: "policy.rule-of-two", message: `the agent definitions cannot be read, so the rule of two cannot be checked: ${(e as Error).message}` });
    }
  }
  if (values.json) io.out(JSON.stringify({ file, findings }, null, 2));
  else if (findings.length === 0) io.out(`policy check: ${file}: ok`);
  else {
    io.out(`policy check: ${file}: ${findings.length} refused`);
    for (const f of findings) io.out(`  ${f.at}: ${f.message} [${f.rule}]`);
  }
  return findings.length === 0 ? 0 : 1;
};
