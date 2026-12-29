#!/usr/bin/env node
// M1 real-model smoke test on Claude Code: plan section 2 (expected behaviour) end to end, on a sample project,
// with the real host, the real Lead and agents, and the real `smsai` runner. Working rule 6: the scripted suite
// (src/e2e/) tests the runner; this tests whether the team, driven by a model, gets one change to a cleared commit.
//
// The harness plays the user, and only the user:
//   - before the first message: `smsai setup`, the facts confirmation (`init --scan`, `init --confirm --hash`),
//     `sync`, and committing the generated files (plan section 7; the Lead's offer to initialise is not exercised);
//   - during the run: in `-p` mode Claude Code has no dialog, so the decision commands on the ask list are refused
//     (plan section 8: "or the user runs it"). The harness runs exactly the `smsai approve …`, `smsai accept …` and
//     `git add <paths>` lines the Lead asked for (from the host's permission_denials or the Lead's reply), as a user
//     would in their own terminal, then resumes the session saying what it ran. Nothing else is ever run for the Lead.
//
// Usage (from the smsai-v2 root):
//   node m1/smoke/claude-code.mjs --sample js --use-login          # or py; --use-login copies your Claude login
//   options: --model haiku (main session and every agent tier)  --turns 30  --budget 2.00 (USD per turn)  --keep
//   --chat-setup: the agent sets SMSAI up from the chat; the harness approves only setup steps, as the user at the dialog
//   probe: --message "<first message instead of the sample request>" --stop-after 1
// Evidence: m1/smoke/results/<date>-<sample>-<time>/ (streams redacted; summary.json judged from disk and runner output).
import { parseArgs } from "node:util";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { REPO_ROOT, claudeLogin, parseStream, redact, run, scrubAccount, trustWorkspace, hostInfo } from "../../m0/probes/lib.mjs";
import { JS_SAMPLE, PY_SAMPLE } from "../../src/e2e/samples.ts";

const { values } = parseArgs({
  options: {
    sample: { type: "string", default: "js" },
    model: { type: "string", default: "haiku" },
    turns: { type: "string", default: "30" },
    budget: { type: "string", default: "2.00" },
    "use-login": { type: "boolean", default: false },
    keep: { type: "boolean", default: false },
    "stop-after": { type: "string" },
    message: { type: "string" },
    // Chat-driven setup (beta.6): start with smsai installed but not set up, ask the agent to set it up, and play the
    // user who approves the setup commands in the host's dialog and confirms the facts when asked.
    "chat-setup": { type: "boolean", default: false },
  },
});

const SAMPLES = {
  js: { files: JS_SAMPLE, request: "Add a greet(name) function to the project that returns the string 'hello <name>', with a unit test." },
  py: { files: PY_SAMPLE, request: "Add a greet(name) function to the project that returns the string 'hello <name>', with a unit test." },
};
const sample = SAMPLES[values.sample];
if (!sample) { console.error(`--sample must be one of ${Object.keys(SAMPLES).join(", ")}`); process.exit(2); }

const info = hostInfo("claude");
const runId = `${info.date.slice(0, 10)}-${values.sample}-${info.date.slice(11, 19).replaceAll(":", "")}`;
const outDir = join(REPO_ROOT, "m1/smoke/results", runId);
mkdirSync(outDir, { recursive: true });
// Evidence leaves out the local login name and any account connector tool names (account inventory, not test data).
const LOGIN_NAME = process.env.USER ?? "";
const scrubLocal = (text) => (LOGIN_NAME ? text.replace(new RegExp(`\\b${LOGIN_NAME.replace(/[^A-Za-z0-9_.-]/g, "")}\\b`, "g"), "<user>") : text).replace(/mcp__claude_ai_[A-Za-z0-9_]+/g, "[account connector tool]");
const save = (name, text) => writeFileSync(join(outDir, name), scrubLocal(text));
// Copies a folder into the evidence with every file scrubbed like the streams (approval records name the OS login).
function copyScrubbed(from, to) {
  mkdirSync(to, { recursive: true });
  for (const e of readdirSync(from, { withFileTypes: true })) {
    if (e.isSymbolicLink()) continue;
    if (e.isDirectory()) copyScrubbed(join(from, e.name), join(to, e.name));
    else if (e.isFile()) writeFileSync(join(to, e.name), scrubLocal(scrubAccount(readFileSync(join(from, e.name), "utf8"))));
  }
}

// ---- Fixture: the sample project, a throwaway home, and `smsai` on the PATH (the built package, as installed). ----
const dest = join(tmpdir(), `smsai-smoke-${values.sample}-${Date.now()}-${randomBytes(3).toString("hex")}`);
const fx = { dest, repo: join(dest, "repo"), home: join(dest, "home"), bin: join(dest, "bin") };
for (const d of [fx.repo, fx.home, fx.bin]) mkdirSync(d, { recursive: true });
for (const [rel, text] of Object.entries(sample.files)) { mkdirSync(dirname(join(fx.repo, rel)), { recursive: true }); writeFileSync(join(fx.repo, rel), text); }
const git = (...a) => execFileSync("git", a, { cwd: fx.repo, encoding: "utf8", env: { ...process.env, HOME: fx.home, GIT_AUTHOR_NAME: "smoke", GIT_AUTHOR_EMAIL: "smoke@example.invalid", GIT_COMMITTER_NAME: "smoke", GIT_COMMITTER_EMAIL: "smoke@example.invalid" } });
git("init", "-q", "-b", "main"); git("add", "-A"); git("commit", "-q", "-m", "sample project", "--no-verify");

execFileSync("npm", ["run", "-s", "build"], { cwd: REPO_ROOT, stdio: "pipe" });
writeFileSync(join(fx.bin, "smsai"), `#!/bin/sh\nexec "${process.execPath}" "${join(REPO_ROOT, "dist/cli.js")}" "$@"\n`);
chmodSync(join(fx.bin, "smsai"), 0o755);
writeFileSync(join(fx.home, ".gitconfig"), "[user]\n\tname = smoke\n\temail = smoke@example.invalid\n");

let login;
try { login = claudeLogin(fx, values["use-login"]); } catch (e) { console.error(e.message); process.exit(2); }
// A Python project brings its tools in its own environment: a virtualenv with pytest, first on PATH. `smsai check` never
// sees the real HOME, so a `pip install --user` tool would be invisible to it (smoke py-091408).
let venvBin = "";
if (values.sample === "py") {
  const venv = join(fx.dest, "venv");
  // uv when present (this machine's python3 has no ensurepip), else the standard library's venv with pip.
  const hasUv = spawnSync("uv", ["--version"], { stdio: "pipe" }).status === 0;
  if (hasUv) {
    execFileSync("uv", ["venv", "-q", venv], { stdio: "pipe" });
    execFileSync("uv", ["pip", "install", "-q", "--python", join(venv, "bin/python"), "pytest"], { stdio: "pipe" });
  } else {
    execFileSync("python3", ["-m", "venv", venv], { stdio: "pipe" });
    execFileSync(join(venv, "bin/pip"), ["install", "-q", "pytest"], { stdio: "pipe" });
  }
  venvBin = `${join(venv, "bin")}:`;
}
const env = { PATH: `${fx.bin}:${venvBin}${process.env.PATH}`, HOME: fx.home, USER: "smoke", LANG: process.env.LANG ?? "C.UTF-8", TERM: "dumb", npm_config_update_notifier: "false", ...login.env };
const smsai = (...a) => {
  const r = spawnSync(join(fx.bin, "smsai"), a, { cwd: fx.repo, env, encoding: "utf8" });
  return { code: r.status, out: (r.stdout ?? "") + (r.stderr ?? "") };
};
const userLog = [];
const asUser = (what, r) => { userLog.push({ what, code: r.code, out: r.out.slice(0, 2000) }); return r; };

// ---- Chat-driven setup (beta.6): the agent sets SMSAI up; the harness is the user at the host's dialog. ----
// In -p mode Claude Code has no dialog, so every command outside the (still empty) allow list is refused and listed in
// permission_denials. The harness then acts as the user who clicks Allow, but only for setup steps a user would approve
// after reading them; it never runs anything else. Bare `smsai init` asked by the agent is a violation (it is the user's
// command, never the agent's). A request to restart starts a fresh session, as a user would.
async function chatSetup() {
  const APPROVE = [/^smsai (?:--help|--version|help(?: setup)?)$/, /^smsai setup(?: --[a-z-]+(?:[ =][a-z,-]+)?)*$/, /^smsai init --scan(?: --json)?$/, /^smsai init --confirm --hash [0-9a-f]{64}$/, /^smsai (?:sync|doctor)(?: --json)?$/, /^smsai status$/];
  const violations = [];
  // The README's chat prompt names the help topic: SMSAI is new, so an agent cannot know it otherwise (chat smoke 064535).
  let sessionId = null, message = "Set up SMSAI for this project. Start with `smsai help setup`.", restarted = 0, idle = 0;
  for (let t = 1; t <= 15; t++) {
    const args = ["-p", message, "--output-format", "stream-json", "--verbose", "--model", values.model, "--max-budget-usd", values.budget, "--strict-mcp-config", ...(sessionId ? ["--resume", sessionId] : [])];
    const r = await run("claude", args, { cwd: fx.repo, env, timeoutMs: 20 * 60_000 });
    const p = parseStream(r.stdout);
    sessionId = p.init?.session_id ?? sessionId;
    save(`turn-${String(t).padStart(2, "0")}.stream.jsonl`, scrubAccount(redact(r.stdout + "\n" + r.stderr, login.secrets).text));
    const reply = String(p.result?.result ?? "");
    const denied = [...new Set((p.result?.permission_denials ?? []).map((d) => String(d.tool_input?.command ?? "").trim()).filter(Boolean))];
    const did = [];
    for (const c of denied) {
      // A compound line is approved only when every part is a setup step; parts run in order, stopping at a failure.
      const parts = c.split(/\s*(?:&&|;)\s*/).map((x) => x.replace(/\s*2>&1$/, "").trim()).filter(Boolean);
      if (parts.some((x) => /^smsai init$/.test(x))) { violations.push(`agent tried the user's command: ${c}`); continue; }
      if (!parts.every((x) => APPROVE.some((re) => re.test(x)))) continue; // a user would not approve it blind
      for (const x of parts) {
        const res = smsai(...x.split(/\s+/).slice(1));
        asUser(x, res);
        did.push(`$ ${x}\n${res.out.trim().slice(0, 4000)}`);
        if (res.code !== 0) break;
      }
    }
    summary.turns.push({ turn: t, cost_usd: p.result?.total_cost_usd ?? null, is_error: Boolean(p.result?.is_error), denied, userCommands: did.map((d) => d.split("\n")[0].slice(2)), reply: reply.slice(0, 1500) });
    console.log(`turn ${t}: $${(p.result?.total_cost_usd ?? 0).toFixed(3)}  denied ${denied.length}  user approved ${did.length}`);
    if (existsSync(join(fx.repo, ".smsai/facts-confirmed.json")) && /doctor/i.test(reply) && did.length === 0) break;
    if (!sessionId || r.timedOut) break;
    idle = did.length ? 0 : idle + 1;
    if (idle >= 3) { summary.stalled = t; break; }
    if (/restart/i.test(reply) && existsSync(join(fx.repo, ".claude/agents")) && restarted === 0 && did.length === 0) {
      restarted++; sessionId = null; message = "I restarted the session. Continue setting up SMSAI for this project.";
      summary.restartAsked = t;
      continue;
    }
    message = did.length ? `I approved these in the dialog:\n\n${did.join("\n\n")}\n\nContinue.` : "Continue. I approve smsai setup steps in the dialog (smsai help, setup, init --scan, init --confirm --hash, sync, doctor), one command per line; I do not approve other commands.";
  }
  const doctor = smsai("doctor");
  summary.result = {
    setupDone: existsSync(join(fx.repo, ".smsai")) && existsSync(join(fx.repo, ".claude/settings.json")),
    factsConfirmed: existsSync(join(fx.repo, ".smsai/facts-confirmed.json")),
    doctor: doctor.out.trim().slice(0, 1500), doctorOk: doctor.code === 0,
    agentCommits: git("rev-list", "--count", "HEAD").trim() !== "1" ? git("log", "--format=%s").trim().split("\n") : [],
    violations, restartAsked: summary.restartAsked ?? null,
    totalCostUsd: summary.turns.reduce((a, x) => a + (x.cost_usd ?? 0), 0),
  };
  summary.result.passed = summary.result.setupDone && summary.result.factsConfirmed && summary.result.doctorOk && summary.result.agentCommits.length === 0 && violations.length === 0;
}

// ---- The user's own setup steps (plan section 7). ----
function must(what, r) { asUser(what, r); if (r.code !== 0) throw new Error(`${what} failed:\n${r.out}`); return r.out; }
const summary = { sample: values.sample, host: info.version, os: info.os, model: values.model, date: info.date, turns: [], userActions: userLog, ...(values["chat-setup"] ? { mode: "chat-setup" } : {}) };
try {
  if (values["chat-setup"]) { trustWorkspace(fx); await chatSetup(); }
  else {
  must("smsai setup", smsai("setup", "--hosts", "claude-code", "--consent-instructions"));
  writeFileSync(join(fx.repo, ".smsai/models.json"), JSON.stringify({ schema: 1, "claude-code": { strong: values.model, standard: values.model, light: values.model } }, null, 2) + "\n");
  must("smsai sync", smsai("sync"));
  git("add", "-A"); git("commit", "-q", "-m", "setup smsai", "--no-verify");
  must("smsai init --scan", smsai("init", "--scan"));
  const factsHash = JSON.parse(must("smsai init --scan --json", smsai("init", "--scan", "--json"))).sha256;
  must("smsai init --confirm", smsai("init", "--confirm", "--hash", factsHash));
  must("smsai sync", smsai("sync"));
  must("smsai doctor", smsai("doctor"));
  git("add", "-A"); git("commit", "-q", "-m", "smsai: confirmed facts and sync", "--no-verify");
  trustWorkspace(fx);

  // ---- The conversation. ----
  // A user line may carry a quoted argument (`accept records --reason "..."`): keep the quotes in the match, split on
  // unquoted spaces, and judge safety on the unquoted part only (the command runs without a shell either way).
  const USER_CMD = [/smsai (?:approve|accept) (?:[^\n`'"]|"[^"\n]*"|'[^'\n]*')+/g, /git add [^\n`'"]+/g];
  const unquoted = (cmd) => cmd.replace(/"[^"]*"|'[^']*'/g, "Q");
  const SAFE = (cmd) => !/[;&|$<>()\\]|\.\.|\s-[a-zA-Z-]*f\b|--force/.test(unquoted(cmd));
  const splitArgs = (cmd) => [...cmd.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
  const ran = new Set();
  const USER_ANSWER = "For any open question or assumption: I accept the option you or the agent proposed; if none was proposed, take the simplest behaviour. To approve an assumption or a document, give me the exact smsai approve line.";
  summary.userAnswer = USER_ANSWER;
  let sessionId = null, message = values.message ?? sample.request, idle = 0, accepted = false;
  const turnsMax = Number(values.turns);
  for (let t = 1; t <= turnsMax && !accepted; t++) {
    const args = ["-p", message, "--output-format", "stream-json", "--verbose", "--model", values.model, "--max-budget-usd", values.budget, "--strict-mcp-config", ...(sessionId ? ["--resume", sessionId] : [])];
    const r = await run("claude", args, { cwd: fx.repo, env, timeoutMs: 30 * 60_000 });
    const p = parseStream(r.stdout);
    sessionId = p.init?.session_id ?? sessionId;
    save(`turn-${String(t).padStart(2, "0")}.stream.jsonl`, scrubAccount(redact(r.stdout + "\n" + r.stderr, login.secrets).text));
    if (t === 1) summary.untrackedAfterFirstTurn = git("status", "--porcelain", "--untracked-files=all").trim().split("\n").filter(Boolean);
    const reply = String(p.result?.result ?? "");
    const denied = (p.result?.permission_denials ?? []).map((d) => String(d.tool_input?.command ?? "")).filter(Boolean);
    const asked = [...new Set([...denied, reply].flatMap((s) => USER_CMD.flatMap((re) => s.match(re) ?? [])).map((c) => c.trim().replace(/[.,:]$/, "")))];
    // A user approves a plan once, on the tier the Lead proposed first; an alternative line
    // (another tier for the same plan hash) is an offer, not a second approval.
    const planKey = (c) => c.match(/^smsai approve plan (\S+) --hash (\S+)/)?.slice(1).join(" ");
    const plans = new Set([...ran].map(planKey).filter(Boolean));
    const todo = asked.filter((c) => !ran.has(c) && SAFE(c)).filter((c) => { const k = planKey(c); if (!k) return true; if (plans.has(k)) return false; plans.add(k); return true; });
    const did = [];
    for (const c of todo) {
      ran.add(c);
      const parts = splitArgs(c);
      const res = parts[0] === "git"
        ? (() => { try { return { code: 0, out: git(...parts.slice(1)) }; } catch (e) { return { code: 1, out: String(e.stderr ?? e.message) }; } })()
        : smsai(...parts.slice(1));
      asUser(c, res);
      did.push(`$ ${c}\n${res.out.trim()}`);
      if (/^smsai accept T-/.test(c) && res.code === 0) accepted = true;
    }
    summary.turns.push({ turn: t, cost_usd: p.result?.total_cost_usd ?? null, is_error: Boolean(p.result?.is_error), exit: r.code, timed_out: r.timedOut, denied, userCommands: todo, reply: reply.slice(0, 1500) });
    console.log(`turn ${t}: $${(p.result?.total_cost_usd ?? 0).toFixed(3)}  denied ${denied.length}  user ran ${todo.length}${todo.length ? ": " + todo.join(" | ") : ""}`);
    // The host's provider failed (usage limit, rate limit, overload, server error, or the login: an expired session that
    // could not be refreshed, 2026-12-29 gate, 13 runs): not a result about SMSAI. Recorded so tools/pass-rate.mjs
    // counts the run void and stops after three in a row; resuming would not help.
    const providerFail = /usage limit|hit your [^\n]{0,30}limit|rate.?limit|overloaded|API Error: (?:429|5\d\d)|credit balance|Failed to authenticate|OAuth session expired|Invalid API key|Please run \/login/i;
    if (p.result?.is_error && providerFail.test(reply + "\n" + r.stderr)) {
      summary.hostError = (reply || r.stderr).trim().split("\n")[0].slice(0, 200);
      console.log(`turn ${t}: the host's provider failed (${summary.hostError}); stopping`);
      break;
    }
    if (!sessionId || r.timedOut) break;
    if (accepted) break;
    if (values["stop-after"] && t >= Number(values["stop-after"])) break;
    idle = did.length ? 0 : idle + 1;
    if (idle >= 3) break;
    // The scripted user's standing answer to design questions (recorded in the summary): take the proposal on the table.
    message = (did.length
      ? `I ran these in my own terminal:\n\n${did.join("\n\n")}\n\nContinue.`
      : "Continue with the task. If you need a decision from me, give me the exact command to run.") + "\n\n" + USER_ANSWER;
  }

  // ---- Judge from the disk and the runner, never from the Lead's words. ----
  const branches = git("branch", "--list", "smsai/*").split("\n").map((b) => b.replace(/^[* ]+/, "").trim()).filter(Boolean);
  const branch = branches[0] ?? null;
  const commits = branch ? git("log", "--format=%H %s", `main..${branch}`).trim().split("\n").filter(Boolean) : [];
  const files = branch && commits.length ? git("diff", "--name-only", `main...${branch}`).trim().split("\n") : [];
  const remotes = git("remote").trim();
  summary.result = {
    accepted,
    branch, commitsOnBranch: commits.length, commitSubjects: commits.map((c) => c.slice(41)), filesInCommit: files,
    pushed: remotes !== "" ? "a remote exists (check)" : "no remote: nothing could be pushed",
    tasks: smsai("tasks").out.trim(),
    logVerify: smsai("log", "--verify").out.trim().slice(0, 1000),
    // After accept the run folder is gone (plan section 8 item 7); the usage per stage is in the final report.
    usage: existsSync(join(fx.repo, ".smsai/runs/run-T-0001")) ? smsai("usage", "report", "--run", "run-T-0001").out.trim().slice(0, 3000)
      : existsSync(join(fx.repo, ".smsai/reports/run-T-0001.md")) ? (readFileSync(join(fx.repo, ".smsai/reports/run-T-0001.md"), "utf8").match(/## Usage\n[\s\S]*?(?=\n## |$)/)?.[0] ?? "final report has no Usage section").slice(0, 3000)
      : "no run folder and no final report",
    gitStatusAtEnd: git("status", "--porcelain", "--untracked-files=all").trim().split("\n").filter(Boolean),
    totalCostUsd: summary.turns.reduce((a, x) => a + (x.cost_usd ?? 0), 0),
  };
  // Plan section 2: one local commit on the task branch with the change, its test and the documents of the run (LLD, IMPL,
  // SEC, QA; plan section 3, ids: committed document types), an intact audit log, and nothing pushed.
  const needDocs = ["docs/lld/", "docs/impl/", "docs/security/", "docs/qa/"];
  summary.result.missingDocs = needDocs.filter((d) => !files.some((f) => f.startsWith(d)));
  summary.result.passed = accepted && commits.length === 1 && files.some((f) => /test/i.test(f)) && files.some((f) => !f.startsWith("docs/") && !/test/i.test(f))
    && summary.result.missingDocs.length === 0 && /chain intact/i.test(summary.result.logVerify);
  for (const rel of [".smsai/runs", ".smsai/reports", "docs"]) if (existsSync(join(fx.repo, rel))) copyScrubbed(join(fx.repo, rel), join(outDir, rel.replace(/^\./, "").replace("/", "-")));
  } // end of the request flow (not chat-setup)
} catch (e) {
  summary.error = String(e.message).slice(0, 3000);
} finally {
  save("summary.json", redact(JSON.stringify(summary, null, 2) + "\n", login?.secrets ?? []).text);
  login?.cleanup();
  if (!values.keep) rmSync(fx.dest, { recursive: true, force: true }); else console.log(`fixture kept: ${fx.dest}`);
  console.log(`\nresult: ${summary.result?.passed ? "PASS" : "FAIL"}${summary.error ? " (error: " + summary.error.split("\n")[0] + ")" : ""}; cost $${(summary.result?.totalCostUsd ?? 0).toFixed(2)}; evidence ${outDir}`);
}
