// Shared parts of the real-model smoke tests (m1/smoke/<host>.mjs): the sample project, a throwaway home, `smsai` on
// the PATH, the user's own setup steps, the conversation loop in which the harness plays the user (and only the user),
// and the judgement from the disk and the runner. A host module supplies only how to send one turn and read its reply.
// Same rules as m1/smoke/claude-code.mjs (its header explains them); that harness predates this module.
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { REPO_ROOT, redact, scrubAccount } from "../../m0/probes/lib.mjs";
import { JS_SAMPLE, PY_SAMPLE } from "../../src/e2e/samples.ts";

export const SAMPLES = {
  js: { files: JS_SAMPLE, request: "Add a greet(name) function to the project that returns the string 'hello <name>', with a unit test." },
  py: { files: PY_SAMPLE, request: "Add a greet(name) function to the project that returns the string 'hello <name>', with a unit test." },
};

const LOGIN_NAME = process.env.USER ?? "";
export const scrubLocal = (text) => (LOGIN_NAME ? text.replace(new RegExp(`\\b${LOGIN_NAME.replace(/[^A-Za-z0-9_.-]/g, "")}\\b`, "g"), "<user>") : text).replace(/mcp__claude_ai_[A-Za-z0-9_]+/g, "[account connector tool]");

function copyScrubbed(from, to) {
  mkdirSync(to, { recursive: true });
  for (const e of readdirSync(from, { withFileTypes: true })) {
    if (e.isSymbolicLink()) continue;
    if (e.isDirectory()) copyScrubbed(join(from, e.name), join(to, e.name));
    else if (e.isFile()) writeFileSync(join(to, e.name), scrubLocal(scrubAccount(readFileSync(join(from, e.name), "utf8"))));
  }
}

/**
 * host: {
 *   id, label, hostVersion, os,
 *   models(model) -> the `.smsai/models.json` entry for this host,
 *   prepare(fx, env) -> optional extra setup (trust, config),
 *   turn({ message, sessionId, fx, env, model }) -> Promise<{ sessionId, reply, denied: string[], cost, raw, exit, timedOut, isError }>
 * }
 */
export async function runSmoke(host, { sample: sampleId, model, turns, keep, stopAfter, message: firstMessage, secrets = [], extraEnv = {}, baseDir = tmpdir(), setupFlags = [] }) {
  const sample = SAMPLES[sampleId];
  if (!sample) throw new Error(`--sample must be one of ${Object.keys(SAMPLES).join(", ")}`);
  const date = new Date().toISOString();
  const runId = `${date.slice(0, 10)}-${host.id}-${sampleId}-${date.slice(11, 19).replaceAll(":", "")}`;
  const outDir = join(REPO_ROOT, "m1/smoke/results", runId);
  mkdirSync(outDir, { recursive: true });
  // secrets: a list, or a function for a login a host's prepare() sets up after this point (read at every save).
  const save = (name, text) => writeFileSync(join(outDir, name), scrubLocal(redact(text, typeof secrets === "function" ? secrets() : secrets).text));

  // baseDir: Codex will not set up its sandbox with its home under /tmp (M0), so its harness passes ~/.cache.
  mkdirSync(baseDir, { recursive: true });
  const dest = join(baseDir, `smsai-smoke-${host.id}-${sampleId}-${Date.now()}-${randomBytes(3).toString("hex")}`);
  const fx = { dest, repo: join(dest, "repo"), home: join(dest, "home"), bin: join(dest, "bin") };
  for (const d of [fx.repo, fx.home, fx.bin]) mkdirSync(d, { recursive: true });
  for (const [rel, text] of Object.entries(sample.files)) { mkdirSync(dirname(join(fx.repo, rel)), { recursive: true }); writeFileSync(join(fx.repo, rel), text); }
  const gitEnv = { ...process.env, HOME: fx.home, GIT_AUTHOR_NAME: "smoke", GIT_AUTHOR_EMAIL: "smoke@example.invalid", GIT_COMMITTER_NAME: "smoke", GIT_COMMITTER_EMAIL: "smoke@example.invalid" };
  const git = (...a) => execFileSync("git", a, { cwd: fx.repo, encoding: "utf8", env: gitEnv });
  git("init", "-q", "-b", "main"); git("add", "-A"); git("commit", "-q", "-m", "sample project", "--no-verify");

  execFileSync("npm", ["run", "-s", "build"], { cwd: REPO_ROOT, stdio: "pipe" });
  writeFileSync(join(fx.bin, "smsai"), `#!/bin/sh\nexec "${process.execPath}" "${join(REPO_ROOT, "dist/cli.js")}" "$@"\n`);
  chmodSync(join(fx.bin, "smsai"), 0o755);
  writeFileSync(join(fx.home, ".gitconfig"), "[user]\n\tname = smoke\n\temail = smoke@example.invalid\n");

  let venvBin = "";
  if (sampleId === "py") {
    const venv = join(fx.dest, "venv");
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
  const env = { PATH: `${fx.bin}:${venvBin}${process.env.PATH}`, HOME: fx.home, USER: "smoke", LANG: process.env.LANG ?? "C.UTF-8", TERM: "dumb", npm_config_update_notifier: "false", ...extraEnv };
  const smsai = (...a) => {
    const r = spawnSync(join(fx.bin, "smsai"), a, { cwd: fx.repo, env, encoding: "utf8" });
    return { code: r.status, out: (r.stdout ?? "") + (r.stderr ?? "") };
  };
  const userLog = [];
  const asUser = (what, r) => { userLog.push({ what, code: r.code, out: r.out.slice(0, 2000) }); return r; };
  const must = (what, r) => { asUser(what, r); if (r.code !== 0) throw new Error(`${what} failed:\n${r.out}`); return r.out; };
  const summary = { host: host.label, hostVersion: host.hostVersion, sample: sampleId, os: host.os, model, date, turns: [], userActions: userLog };

  try {
    // The host's own one-time steps the user takes (trusting the folder), before setup and doctor check them.
    await host.prepare?.(fx, env);
    // ---- The user's own setup steps (plan section 7). ----
    must("smsai setup", smsai("setup", "--hosts", host.id, "--consent-instructions", ...setupFlags));
    writeFileSync(join(fx.repo, ".smsai/models.json"), JSON.stringify({ schema: 1, [host.id]: host.models(model) }, null, 2) + "\n");
    must("smsai sync", smsai("sync"));
    git("add", "-A"); git("commit", "-q", "-m", "setup smsai", "--no-verify");
    must("smsai init --scan", smsai("init", "--scan"));
    const factsHash = JSON.parse(must("smsai init --scan --json", smsai("init", "--scan", "--json"))).sha256;
    must("smsai init --confirm", smsai("init", "--confirm", "--hash", factsHash));
    must("smsai sync", smsai("sync"));
    summary.doctor = must("smsai doctor", smsai("doctor")).trim().slice(0, 2000);
    git("add", "-A"); git("commit", "-q", "-m", "smsai: confirmed facts and sync", "--no-verify");

    // ---- The conversation: the harness runs only the user's own commands the Lead asked for. ----
    const USER_CMD = [/smsai (?:approve|accept) (?:[^\n`'"]|"[^"\n]*"|'[^'\n]*')+/g, /git add [^\n`'"]+/g];
    const unquoted = (cmd) => cmd.replace(/"[^"]*"|'[^']*'/g, "Q");
    const SAFE = (cmd) => !/[;&|$<>()\\]|\.\.|\s-[a-zA-Z-]*f\b|--force/.test(unquoted(cmd));
    const splitArgs = (cmd) => [...cmd.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
    const ran = new Set();
    const USER_ANSWER = "For any open question or assumption: I accept the option you or the agent proposed; if none was proposed, take the simplest behaviour. To approve an assumption or a document, give me the exact smsai approve line.";
    summary.userAnswer = USER_ANSWER;
    let sessionId = null, message = firstMessage ?? sample.request, idle = 0, accepted = false, stalls = 0;
    for (let t = 1; t <= turns && !accepted; t++) {
      const r = await host.turn({ message, sessionId, fx, env, model });
      sessionId = r.sessionId ?? sessionId;
      save(`turn-${String(t).padStart(2, "0")}.events.jsonl`, scrubAccount(r.raw));
      if (t === 1) summary.untrackedAfterFirstTurn = git("status", "--porcelain", "--untracked-files=all").trim().split("\n").filter(Boolean);
      const asked = [...new Set([...r.denied, r.reply].flatMap((s) => USER_CMD.flatMap((re) => s.match(re) ?? [])).map((c) => c.trim().replace(/[.,:]$/, "")))];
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
      summary.turns.push({ turn: t, cost_usd: r.cost, is_error: r.isError, exit: r.exit, timed_out: r.timedOut, ...(r.idled ? { stalled: true } : {}), ...(r.hostError ? { host_error: r.hostError } : {}), ...(r.killedOutside ? { killed_outside: "the host was killed by a signal the harness never sent (out of memory?)" } : {}), denied: r.denied, userCommands: todo, reply: r.reply.slice(0, 1500) });
      console.log(`turn ${t}: $${(r.cost ?? 0).toFixed(3)}  denied ${r.denied.length}  user ran ${todo.length}${todo.length ? ": " + todo.join(" | ") : ""}`);
      if (r.hostError) { console.log(`turn ${t}: the host's provider failed (${r.hostError}); stopping, resuming will not help`); summary.hostError = r.hostError; break; }
      if (!sessionId || r.timedOut) break;
      // A stalled model call (no output for the host's idle limit): resume the same session, at most twice in a row.
      if ((r.idled || r.killedOutside) && !did.length) {
        stalls += 1;
        if (stalls > 2) break;
        console.log(`turn ${t}: ${r.killedOutside ? "host killed from outside (out of memory?)" : "stalled (no output)"}, resuming the session (${stalls}/2)`);
        message = "Continue with the task where you stopped.\n\n" + USER_ANSWER;
        continue;
      }
      stalls = 0;
      if (accepted) break;
      if (stopAfter && t >= stopAfter) break;
      idle = did.length ? 0 : idle + 1;
      if (idle >= 3) break;
      message = (did.length
        ? `I ran these in my own terminal:\n\n${did.join("\n\n")}\n\nContinue.`
        : "Continue with the task. If you need a decision from me, give me the exact command to run.") + "\n\n" + USER_ANSWER;
    }

    // ---- Judge from the disk and the runner, never from the Lead's words. ----
    const branches = git("branch", "--list", "smsai/*").split("\n").map((b) => b.replace(/^[* ]+/, "").trim()).filter(Boolean);
    const branch = branches[0] ?? null;
    const commits = branch ? git("log", "--format=%H %s", `main..${branch}`).trim().split("\n").filter(Boolean) : [];
    const files = branch && commits.length ? git("diff", "--name-only", `main...${branch}`).trim().split("\n") : [];
    summary.result = {
      accepted, branch, commitsOnBranch: commits.length, commitSubjects: commits.map((c) => c.slice(41)), filesInCommit: files,
      pushed: git("remote").trim() !== "" ? "a remote exists (check)" : "no remote: nothing could be pushed",
      tasks: smsai("tasks").out.trim(),
      logVerify: smsai("log", "--verify").out.trim().slice(0, 1000),
      usage: existsSync(join(fx.repo, ".smsai/runs/run-T-0001")) ? smsai("usage", "report", "--run", "run-T-0001").out.trim().slice(0, 3000)
        : existsSync(join(fx.repo, ".smsai/reports/run-T-0001.md")) ? (readFileSync(join(fx.repo, ".smsai/reports/run-T-0001.md"), "utf8").match(/## Usage\n[\s\S]*?(?=\n## |$)/)?.[0] ?? "final report has no Usage section").slice(0, 3000)
        : "no run folder and no final report",
      gitStatusAtEnd: git("status", "--porcelain", "--untracked-files=all").trim().split("\n").filter(Boolean),
      totalCostUsd: summary.turns.reduce((a, x) => a + (x.cost_usd ?? 0), 0),
    };
    const needDocs = ["docs/lld/", "docs/impl/", "docs/security/", "docs/qa/"];
    summary.result.missingDocs = needDocs.filter((d) => !files.some((f) => f.startsWith(d)));
    summary.result.passed = accepted && commits.length === 1 && files.some((f) => /test/i.test(f)) && files.some((f) => !f.startsWith("docs/") && !/test/i.test(f))
      && summary.result.missingDocs.length === 0 && /chain intact/i.test(summary.result.logVerify);
    for (const rel of [".smsai/runs", ".smsai/reports", "docs"]) if (existsSync(join(fx.repo, rel))) copyScrubbed(join(fx.repo, rel), join(outDir, rel.replace(/^\./, "").replace("/", "-")));
  } catch (e) {
    summary.error = String(e.message).slice(0, 3000);
  } finally {
    save("summary.json", JSON.stringify(summary, null, 2) + "\n");
    if (!keep) rmSync(fx.dest, { recursive: true, force: true }); else console.log(`fixture kept: ${fx.dest}`);
    console.log(`\nresult: ${summary.result?.passed ? "PASS" : "FAIL"}${summary.error ? " (error: " + summary.error.split("\n")[0] + ")" : ""}; cost $${(summary.result?.totalCostUsd ?? 0).toFixed(2)}; evidence ${outDir}`);
  }
  return summary;
}
