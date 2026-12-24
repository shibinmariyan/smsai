#!/usr/bin/env node
// Real-model smoke test on Codex (M4 item 8): plan section 2 end to end on a sample project, with `codex exec`, the
// generated machine config (`.codex/config.toml`), the roles, the Lead in AGENTS.md and the real runner reached through
// the `smsai` MCP server. `codex exec` has no dialog (M0 H-11): the user's decisions are refused by the MCP tool, and the
// harness runs exactly the lines the Lead asks for, as the user would in a terminal (lib.mjs).
//
// Usage (from the smsai-v2 root):
//   SMSAI_PROBE_OPENAI_API_KEY=... node m1/smoke/codex.mjs --sample js          # an API key, through the environment
//   node m1/smoke/codex.mjs --sample js --use-login                             # a copy of ~/.codex/auth.json, removed after
// Options: --model <name> (default: Codex's own)  --turns 30  --keep  --stop-after N  --message <text>
// The fixture lives under ~/.cache/smsai-probes: Codex will not set up its sandbox with its home under /tmp (M0).
// The fixture's own Codex home trusts the fixture project only; the user's Codex config is never read or changed.
import { parseArgs } from "node:util";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync, realpathSync, existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { run } from "../../m0/probes/lib.mjs";
import { hostLogin } from "../../m0/probes/model-lib.mjs";
import { runSmoke } from "./lib.mjs";

const { values } = parseArgs({
  options: {
    sample: { type: "string", default: "js" },
    model: { type: "string" },
    turns: { type: "string", default: "30" },
    keep: { type: "boolean", default: false },
    "use-login": { type: "boolean", default: false },
    "stop-after": { type: "string" },
    message: { type: "string" },
  },
});

/** `codex exec --json`: thread.started (thread_id), item.completed (agent_message, mcp_tool_call), turn.completed (usage). */
function parse(stdout, stderr) {
  const events = [];
  for (const line of stdout.split("\n")) {
    if (!line.trim().startsWith("{")) continue;
    try { events.push(JSON.parse(line)); } catch { /* not an event */ }
  }
  const texts = [];
  const denied = [];
  for (const e of events) {
    const it = e.item ?? {};
    if (e.type === "item.completed" && it.type === "agent_message" && it.text) texts.push(it.text);
    // The MCP tool refuses a user decision with its own message; the harness reads the command from it.
    if (e.type === "item.completed" && it.type === "mcp_tool_call" && /user's own|refused|run it in your terminal/i.test(JSON.stringify(it.result ?? it.error ?? ""))) denied.push(`smsai ${(it.arguments?.args ?? []).join(" ")}`);
  }
  // A command an execpolicy rule forbids leaves only a stderr line (M0); kept for the record.
  for (const l of stderr.split("\n")) if (/rejected|forbidden|blocked/i.test(l)) denied.push(l.trim().slice(0, 300));
  // A provider failure (the user's usage limit, a rate limit, an outage) makes the run void, never a failure (counting
  // rule in tools/pass-rate.mjs). Batch 2026-12-23: 18 Python runs failed on "You've hit your usage limit" and counted.
  const providerFail = /usage limit|hit your [^\n]{0,30}limit|rate.?limit|overloaded|too many requests|\b(?:429|5\d\d)\b[^\n]{0,40}(?:error|status)|purchase more credits/i;
  const failure = events.map((e) => (e.type === "turn.failed" ? e.error?.message : e.type === "error" ? e.message : null)).find((m) => m && providerFail.test(m));
  return { sessionId: events.find((e) => e.type === "thread.started")?.thread_id ?? null, reply: texts.join("\n"), denied, cost: null, isError: events.some((e) => e.type === "error" || e.type === "turn.failed"), hostError: failure ? failure.split("\n")[0].slice(0, 200) : null };
}

/** The newest step Codex recorded for the fixture (its session files' modification time), for the idle watchdog. */
function lastStep(env) {
  const root = join(env.HOME, ".codex", "sessions");
  let latest = 0;
  const walk = (d) => {
    if (!existsSync(d)) return;
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      const st = statSync(p);
      if (st.isDirectory()) walk(p); else latest = Math.max(latest, st.mtimeMs);
    }
  };
  walk(root);
  return latest;
}

const version = spawnSync("codex", ["--version"], { encoding: "utf8" }).stdout.trim();
let login = null;
const host = {
  id: "codex",
  label: "Codex",
  hostVersion: version,
  os: `${process.platform} ${spawnSync("uname", ["-r"], { encoding: "utf8" }).stdout.trim()}`,
  models: (m) => (m ? { strong: m, standard: m, light: m } : {}),
  prepare(fx) {
    const home = join(fx.home, ".codex");
    mkdirSync(home, { recursive: true });
    // What the user does once: trust the project, so Codex applies its .codex/config.toml (M0 H-26c).
    writeFileSync(join(home, "config.toml"), `[projects.${JSON.stringify(realpathSync(fx.repo))}]\ntrust_level = "trusted"\n`);
    login = hostLogin({ keyVar: "SMSAI_PROBE_OPENAI_API_KEY", hostVar: "CODEX_API_KEY", useLogin: values["use-login"], src: join(homedir(), ".codex", "auth.json"), dst: join(home, "auth.json") });
  },
  async turn({ message, sessionId, fx, env, model }) {
    const common = ["--json", "--skip-git-repo-check", ...(model ? ["-m", model] : [])];
    const args = sessionId ? ["exec", "resume", ...common, sessionId, message] : ["exec", ...common, "-C", fx.repo, message];
    const r = await run("codex", args, { cwd: fx.repo, env: { ...env, ...(login?.env ?? {}) }, timeoutMs: 45 * 60_000, idleMs: 12 * 60_000, activity: () => lastStep(env) });
    const p = parse(r.stdout, r.stderr);
    return { ...p, raw: `${r.stdout}\n${r.stderr}`, exit: r.code, timedOut: r.timedOut, idled: r.idled };
  },
};

const secretsFor = () => login?.secrets ?? [];
try {
  await runSmoke(host, {
    sample: values.sample, model: values.model, turns: Number(values.turns), keep: values.keep,
    baseDir: join(homedir(), ".cache", "smsai-probes"),
    secrets: secretsFor,
    ...(values["stop-after"] ? { stopAfter: Number(values["stop-after"]) } : {}),
    ...(values.message ? { message: values.message } : {}),
  });
} finally {
  login?.cleanup();
}
