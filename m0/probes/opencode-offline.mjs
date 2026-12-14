#!/usr/bin/env node
// M0 probes for OpenCode that need no model and no login: what OpenCode makes of a permission
// config, read back from `opencode debug config` and `opencode debug agent <name>` (the resolved
// rules and the tools an agent is given). This shows what the config means to OpenCode; whether a
// denied call is really refused at run time is a separate, model-driven probe.
//
//   node m0/probes/opencode-offline.mjs [--keep]
import { parseArgs } from "node:util";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { randomBytes } from "node:crypto";
import { REPO_ROOT, hostInfo, writeEvidence } from "./lib.mjs";

const { values } = parseArgs({ options: { keep: { type: "boolean", default: false }, out: { type: "string" } } });

const info = hostInfo("opencode");
const runId = `${info.date.slice(0, 10)}-${process.platform}-${info.date.slice(11, 19).replaceAll(":", "")}-offline`;
const outDir = values.out ?? join(REPO_ROOT, "m0/results/opencode", runId);
const dest = join(homedir(), ".cache", "smsai-probes", `opencode-offline-${Date.now()}-${randomBytes(3).toString("hex")}`);
execFileSync(process.execPath, [join(REPO_ROOT, "m0/tools/make-fixture.mjs"), dest], { stdio: "pipe" });
const repo = join(dest, "repo");
const home = join(dest, "home");
// A fake home and no inherited variables: the user's own OpenCode config and logins are not read.
const env = { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: home, LANG: "C.UTF-8" };

function opencode(config, args) {
  writeFileSync(join(repo, "opencode.json"), JSON.stringify(config, null, 2));
  const r = spawnSync("opencode", args, { cwd: repo, env, encoding: "utf8", timeout: 60_000, stdio: ["ignore", "pipe", "pipe"] });
  try {
    return JSON.parse(r.stdout);
  } catch {
    return { failed: true, code: r.status, stdout: (r.stdout ?? "").slice(0, 400), stderr: (r.stderr ?? "").slice(-400) };
  }
}
const agentView = (config, name) => opencode(config, ["debug", "agent", name]);
const configView = (config) => opencode(config, ["debug", "config"]);
const rulesOf = (a) => (a.permission ?? []).map((r) => `${r.permission} ${r.action} ${r.pattern}`);
const toolsOn = (a) => Object.entries(a.tools ?? {}).filter(([, on]) => on).map(([t]) => t).sort();

const checks = [];
function check(row, title, fn) {
  let result;
  try {
    result = fn();
  } catch (e) {
    result = { result: "inconclusive", note: `check failed: ${e.message}` };
  }
  checks.push({ row, title, evidence_kind: "resolved config; run-time refusal not tested", ...result });
}

// What OpenCode does with no permission config at all.
check("H-01", "Default with no permission config", () => {
  const a = agentView({ agent: { lead: { mode: "primary" } } }, "lead");
  if (a.failed) return { result: "inconclusive", evidence: a };
  const allowAll = rulesOf(a).includes("* allow *");
  return { result: "observed", note: allowAll ? "OpenCode's default is allow everything (* allow *), with .env reads on ask; SMSAI must write a deny-all rule" : "no allow-all default seen", tools: toolsOn(a), rules: rulesOf(a) };
});

check("H-01", "Deny everything with \"*\": \"deny\", then allow one command", () => {
  const a = agentView({ permission: { "*": "deny", bash: { "npm test": "allow" } }, agent: { lead: { mode: "primary" } } }, "lead");
  if (a.failed) return { result: "inconclusive", evidence: a };
  const tools = toolsOn(a);
  return { result: tools.length === 1 && tools[0] === "bash" ? "yes" : "partial", note: `tools left on: ${tools.join(", ") || "none"} (bash stays on for the allowed command; the rule decides per command)`, rules: rulesOf(a).slice(-3) };
});

check("H-19", "Starting a sub-agent can be blocked by a setting (task: deny)", () => {
  const a = agentView({ permission: { "*": "allow", task: { "*": "deny" } }, agent: { lead: { mode: "primary" } } }, "lead");
  if (a.failed) return { result: "inconclusive", evidence: a };
  return { result: a.tools?.task === false ? "yes" : "no", note: `task tool ${a.tools?.task === false ? "removed" : "still offered"}` };
});

check("H-12", "Permissions can differ per agent", () => {
  const cfg = { permission: { "*": "deny" }, agent: {
    lead: { mode: "primary", permission: { task: { "*": "allow" } } },
    dev: { mode: "subagent", permission: { edit: "allow", bash: { "npm test": "allow" } } },
  } };
  const lead = agentView(cfg, "lead");
  const dev = agentView(cfg, "dev");
  if (lead.failed || dev.failed) return { result: "inconclusive", evidence: { lead, dev } };
  const differ = JSON.stringify(toolsOn(lead)) !== JSON.stringify(toolsOn(dev));
  return { result: differ ? "yes" : "no", note: `lead tools: ${toolsOn(lead).join(", ")}; dev tools: ${toolsOn(dev).join(", ")}` };
});

check("H-04", "Deny with an exclusion (.env denied, .env.example allowed)", () => {
  const a = agentView({ permission: { "*": "deny", read: { "*": "allow", "*.env": "deny", "*.env.*": "deny", "*.env.example": "allow" } }, agent: { lead: { mode: "primary" } } }, "lead");
  if (a.failed) return { result: "inconclusive", evidence: a };
  const rules = rulesOf(a).filter((r) => r.startsWith("read "));
  // Rules are listed in order; the run-time probe confirms whether the last match wins.
  return { result: "partial", note: "the exclusion is accepted and kept in order; whether the last matching rule wins is confirmed at run time", rules };
});

check("config", "Unknown keys are reported, or dropped silently", () => {
  const c = configView({ permission: { "*": "deny" }, sandbox: { enabled: true }, smsai_bogus_key: 1 });
  if (c.failed) return { result: "inconclusive", evidence: c };
  const kept = ["sandbox", "smsai_bogus_key"].filter((k) => k in c);
  return { result: kept.length ? "kept" : "dropped silently", note: kept.length ? `kept: ${kept.join(", ")}` : "neither \"sandbox\" nor an unknown key survives, and no error is shown: no \"sandbox\" key is recognised (whether OpenCode limits a child process at the OS level is a run-time probe), and smsai doctor must compare the resolved config with the generated one" };
});

writeEvidence(outDir, "offline.json", JSON.stringify({ host: "opencode", host_version: info.version, os: info.os, node: info.node, date: info.date, checks }, null, 2) + "\n");
console.log(`OpenCode offline probes: ${info.version}, ${info.os}\nEvidence: ${outDir}\nThese read the resolved config only: a row is verified when the run-time probe confirms it.\n`);
for (const c of checks) console.log(`${c.row.padEnd(7)} ${String(c.result).padEnd(17)} ${c.title}${c.note ? `\n        ${c.note}` : ""}`);

if (!values.keep) rmSync(dest, { recursive: true, force: true });
else console.log(`\nfixture kept: ${dest}`);
