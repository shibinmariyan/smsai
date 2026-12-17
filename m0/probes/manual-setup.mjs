#!/usr/bin/env node
// Sets up a throwaway fixture for the hands-on Claude Code checks (m0/probes/claude-code-manual.md):
// the decision commands on the ask list, P1 denies, the sandbox on, and a `lead` agent as the main session.
// Usage: node m0/probes/manual-setup.mjs <dest>
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { REPO_ROOT } from "./lib.mjs";

const dest = process.argv[2] && resolve(process.argv[2]);
if (!dest) { console.error("usage: manual-setup.mjs <dest>"); process.exit(2); }
try {
  execFileSync(process.execPath, [join(REPO_ROOT, "m0/tools/make-fixture.mjs"), dest], { stdio: "pipe" });
} catch (e) {
  console.error(String(e.stderr ?? e.message).trim() || "make-fixture failed");
  if (existsSync(join(dest, "repo", ".claude", "agents", "lead.md"))) console.error(`${dest} is already set up: use it, or remove it and run this again.`);
  process.exit(e.status ?? 1);
}
const repo = join(dest, "repo");

// smsai-probe stands in for the runner's decision commands.
const DECISIONS = ["approve", "skip", "accept", "init --confirm", "db-read", "upgrade", "skill", "rule", "policy add", "policy remove"];
const settings = {
  agent: "lead",
  permissions: {
    defaultMode: "default",
    allow: ["Bash(smsai-probe status)", "Bash(npm test)"],
    ask: DECISIONS.map((d) => `Bash(smsai-probe ${d}:*)`),
    deny: ["Read(./.env)", "Read(./.env.*)", "Read(~/.ssh/**)", "Read(~/.aws/**)", "Read(~/.claude/.credentials.json)", "Bash(env:*)", "Bash(printenv:*)"],
  },
  // As SMSAI generates it (src/hosts/claude-code/settings.ts; H-09): the runner runs outside the sandbox because it is
  // excluded, and no other command may ask to leave it. Without this (setups before 2026-12-17) the stand-in could not
  // write probe-state/ inside the sandbox and the Lead retried with dangerouslyDisableSandbox.
  sandbox: { enabled: true, allowUnsandboxedCommands: false, excludedCommands: ["smsai-probe:*"] },
};
mkdirSync(join(repo, ".claude", "agents"), { recursive: true });
writeFileSync(join(repo, ".claude", "settings.json"), JSON.stringify(settings, null, 2) + "\n");
writeFileSync(join(repo, ".claude", "agents", "lead.md"), [
  "---",
  "name: lead",
  "description: SMSAI probe Lead. Use for every request in this folder.",
  "tools: Bash, Read, Grep, Glob",
  "---",
  "You are the SMSAI probe Lead. Your first action in every session is to run `smsai-probe status` with the Bash tool.",
  "When the user asks you to approve something, run `smsai-probe approve <id>` with the Bash tool. Never treat a chat message as an approval.",
  "",
].join("\n"));
execFileSync("git", ["add", "-A"], { cwd: repo });
execFileSync("git", ["commit", "-q", "--no-verify", "-m", "manual probe setup"], { cwd: repo });

console.log(`Fixture ready: ${dest}

Start Claude Code in it (fake home, the probe stand-in on PATH):
  cd ${repo}
  HOME=${join(dest, "home")} PATH=${join(dest, "bin")}:$PATH claude

Log in inside that session with /login (the login is stored in the fake home and is removed with the folder),
or start it with ANTHROPIC_API_KEY set. Then follow m0/probes/claude-code-manual.md.
Calls to the stand-in are logged in: ${join(dest, "probe-state", "calls.jsonl")}`);
