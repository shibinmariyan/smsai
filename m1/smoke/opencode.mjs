#!/usr/bin/env node
// Real-model smoke test on OpenCode (M4 item 8): plan section 2 end to end on a sample project, with OpenCode, the
// generated `opencode.json` (the Lead as `default_agent`), the real agents and the real `smsai` runner.
// `opencode run` has no dialog: an `ask` rule is rejected at once (M0 H-11), so the decision commands the Lead asks
// for are refused, and the harness runs exactly those lines as the user would in a terminal (lib.mjs).
//
// Usage (from the smsai-v2 root): node m1/smoke/opencode.mjs --sample js [--model opencode/big-pickle] [--turns 30]
// Free models need no login. Evidence: m1/smoke/results/<date>-opencode-<sample>-<time>/.
import { parseArgs } from "node:util";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { run } from "../../m0/probes/lib.mjs";
import { runSmoke } from "./lib.mjs";

const { values } = parseArgs({
  options: {
    sample: { type: "string", default: "js" },
    model: { type: "string", default: "opencode/big-pickle" },
    turns: { type: "string", default: "30" },
    keep: { type: "boolean", default: false },
    "stop-after": { type: "string" },
    message: { type: "string" },
  },
});

const REJECTED = /rejected permission|prevents you from using/i;

/** `opencode run --format json`: one JSON event per line ({ type, sessionID, part }). */
function parse(stdout) {
  const events = [];
  for (const line of stdout.split("\n")) {
    if (!line.trim().startsWith("{")) continue;
    try { events.push(JSON.parse(line)); } catch { /* not an event */ }
  }
  const texts = [];
  const denied = [];
  let cost = 0;
  for (const e of events) {
    const p = e.part ?? {};
    if (e.type === "tool_use" && p.state?.status === "error" && REJECTED.test(String(p.state?.error ?? ""))) denied.push(String(p.state?.input?.command ?? ""));
    if (e.type === "text" && p.text) texts.push(p.text);
    if (e.type === "step_finish" && typeof p.cost === "number") cost += p.cost;
  }
  return { sessionId: events.find((e) => e.sessionID)?.sessionID ?? null, reply: texts.join("\n"), denied: denied.filter(Boolean), cost, isError: events.some((e) => e.type === "error") };
}

/** The time (ms) OpenCode last recorded a message part in the fixture's database, or 0. */
function lastStep(env) {
  const db = join(env.XDG_DATA_HOME ?? join(env.HOME, ".local", "share"), "opencode", "opencode.db");
  if (!existsSync(db)) return 0;
  const conn = new DatabaseSync(db, { readOnly: true });
  try { return Number(conn.prepare("select max(time_updated) as t from part").get()?.t ?? 0); } finally { conn.close(); }
}

// A provider error OpenCode logged since `since` that resuming will not fix (smoke 190159: the free model's usage limit;
// OpenCode then waits with no output, and the harness sat through three 12-minute stall limits).
const FATAL = /usage limit|quota|insufficient|unauthori[sz]ed|invalid api key|billing/i;
function providerError(env, since) {
  const dir = join(env.XDG_DATA_HOME ?? join(env.HOME, ".local", "share"), "opencode", "log");
  if (!existsSync(dir)) return null;
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".log"))) {
    for (const line of readFileSync(join(dir, f), "utf8").split("\n")) {
      if (!line.includes("level=ERROR") || !line.includes('message="stream error"')) continue;
      const at = Date.parse(line.match(/^timestamp=(\S+)/)?.[1] ?? "");
      const err = line.match(/error\.error="([^"]*)/)?.[1] ?? "";
      if (at >= since && FATAL.test(err)) return err.split(/(?<=\.)\s/)[0].slice(0, 200);
    }
  }
  return null;
}

const version = spawnSync("opencode", ["--version"], { encoding: "utf8" }).stdout.trim();
const host = {
  id: "opencode",
  label: "OpenCode",
  hostVersion: version,
  os: `${process.platform} ${spawnSync("uname", ["-r"], { encoding: "utf8" }).stdout.trim()}`,
  models: (m) => ({ strong: m, standard: m, light: m }),
  async turn({ message, sessionId, fx, env, model }) {
    const args = ["run", "--format", "json", "--model", model, "--dir", fx.repo, ...(sessionId ? ["--session", sessionId] : []), message];
    // A free model's call can hang with no output (smoke 095858: a reasoning step open for 30 minutes); twelve quiet
    // minutes end the turn, and lib.mjs resumes the session. A sub-agent's steps do not reach the parent's stream, so
    // the last step time in OpenCode's own database counts as activity too.
    // OpenCode 1.18.34's memory can run away during a model stream (12 to 22 GB within minutes; six kernel OOM kills on
    // 2026-12-22, two of which also killed the user's browsers). Where a user systemd is available the host runs in a
    // scope capped at SMSAI_SMOKE_MEM (default 6G), so only OpenCode dies.
    // systemd-run needs the user bus; OpenCode itself still gets the harness's scrubbed environment (env -u).
    const BUS = ["DBUS_SESSION_BUS_ADDRESS", "XDG_RUNTIME_DIR"];
    const [cmd, cmdArgs, runEnv] = MEM_CAP
      ? ["systemd-run", ["--user", "--scope", "-q", "-p", `MemoryMax=${MEM_CAP}`, "-p", "MemorySwapMax=0", "env", ...BUS.flatMap((k) => (k in env ? [] : ["-u", k])), "opencode", ...args],
         { ...env, ...Object.fromEntries(BUS.filter((k) => process.env[k] && !(k in env)).map((k) => [k, process.env[k]])) }]
      : ["opencode", args, env];
    const since = Date.now();
    const r = await run(cmd, cmdArgs, { cwd: fx.repo, env: runEnv, timeoutMs: 45 * 60_000, idleMs: 12 * 60_000, activity: () => lastStep(env), abortIf: () => providerError(env, since) });
    const p = parse(r.stdout);
    const hostError = r.killedEarly ? providerError(env, since) : null;
    return { ...p, raw: `${r.stdout}\n${r.stderr}`, exit: r.code, timedOut: r.timedOut, idled: r.idled, killedOutside: r.killedOutside, hostError };
  },
};

const MEM_CAP = (() => {
  const want = process.env.SMSAI_SMOKE_MEM ?? "6G";
  if (want === "off") return null;
  return spawnSync("systemd-run", ["--user", "--scope", "-q", "true"], { stdio: "ignore" }).status === 0 ? want : null;
})();

await runSmoke(host, {
  sample: values.sample, model: values.model, turns: Number(values.turns), keep: values.keep,
  ...(values["stop-after"] ? { stopAfter: Number(values["stop-after"]) } : {}),
  ...(values.message ? { message: values.message } : {}),
});
