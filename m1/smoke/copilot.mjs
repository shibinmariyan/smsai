#!/usr/bin/env node
// Real-model smoke test on GitHub Copilot CLI (M4 item 8): plan section 2 end to end on a sample project, with
// `copilot -p`, the generated hook, agents and MCP entry under `.github/`, the Lead through AGENTS.md, and SMSAI's
// sandbox policy written into the fixture's own Copilot settings (`setup --consent-user-settings`, decision C2).
// `-p` has no dialog, so the run allows every tool (as the M0 probe did): the hook and the sandbox are what decide.
// The user's decisions are refused by the hook and the MCP tool, and the harness runs exactly the lines the Lead asks
// for, as the user would in a terminal (lib.mjs).
//
// Usage (from the smsai-v2 root):
//   SMSAI_PROBE_GH_TOKEN=$(gh auth token) node m1/smoke/copilot.mjs --sample js   # the token stays in the environment
// Options: --model <name> (default: Copilot's own)  --turns 30  --keep  --stop-after N  --message <text>
// The fixture has its own COPILOT_HOME, which trusts the fixture project only; the user's Copilot settings are never read.
import { parseArgs } from "node:util";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../m0/probes/lib.mjs";
import { runSmoke } from "./lib.mjs";

const { values } = parseArgs({
  options: {
    sample: { type: "string", default: "js" },
    model: { type: "string" },
    turns: { type: "string", default: "30" },
    keep: { type: "boolean", default: false },
    "stop-after": { type: "string" },
    message: { type: "string" },
  },
});

const token = process.env.SMSAI_PROBE_GH_TOKEN;
if (!token) {
  console.error("no login: run with SMSAI_PROBE_GH_TOKEN=$(gh auth token) (the token stays in the environment)");
  process.exit(2);
}

/** `copilot -p --output-format json`: one event per line; the session id is in session.start. */
function parse(stdout) {
  const events = [];
  for (const line of stdout.split("\n")) {
    if (!line.trim().startsWith("{")) continue;
    try { events.push(JSON.parse(line)); } catch { /* not an event */ }
  }
  const texts = [];
  const denied = [];
  const starts = new Map();
  for (const e of events) {
    const d = e.data ?? {};
    if (e.type === "assistant.message" && d.content) texts.push(d.content);
    if (e.type === "tool.execution_start") starts.set(d.toolCallId, d.arguments ?? {});
    if (e.type === "tool.execution_complete" && !d.success) {
      const out = String(d.result?.content ?? d.error?.message ?? d.error ?? "");
      if (/SMSAI|user's decision|refused/i.test(out)) {
        const a = starts.get(d.toolCallId) ?? {};
        denied.push(typeof a.command === "string" ? a.command : Array.isArray(a.args) ? `smsai ${a.args.join(" ")}` : out.slice(0, 300));
      }
    }
  }
  const sid = events.find((e) => e.type === "session.start")?.data?.sessionId ?? null;
  return { sessionId: sid, reply: texts.join("\n"), denied, cost: null, isError: events.some((e) => e.type === "session.error") };
}

function lastStep(env) {
  const root = join(env.HOME, ".copilot", "session-state");
  let latest = 0;
  if (!existsSync(root)) return 0;
  for (const s of readdirSync(root)) {
    const f = join(root, s, "events.jsonl");
    if (existsSync(f)) latest = Math.max(latest, statSync(f).mtimeMs);
  }
  return latest;
}

const version = spawnSync("copilot", ["--version"], { encoding: "utf8" }).stdout.trim().split("\n")[0];
const host = {
  id: "copilot",
  label: "GitHub Copilot CLI",
  hostVersion: version,
  os: `${process.platform} ${spawnSync("uname", ["-r"], { encoding: "utf8" }).stdout.trim()}`,
  models: () => ({}),
  prepare(fx, env) {
    // Copilot's home is the fixture's (HOME/.copilot): setup writes the sandbox policy there, never into the user's.
    const home = join(env.HOME, ".copilot");
    mkdirSync(home, { recursive: true });
    // What the user does once: trust the project folder, so the repository hook and MCP server load.
    writeFileSync(join(home, "config.json"), JSON.stringify({ trustedFolders: [realpathSync(fx.repo)] }, null, 2) + "\n");
  },
  async turn({ message, sessionId, fx, env, model }) {
    const args = ["-p", message, "--output-format", "json", "--no-ask-user", "--allow-all-tools", "--no-auto-update", ...(sessionId ? ["--resume", sessionId] : []), ...(model ? ["--model", model] : [])];
    const r = await run("copilot", args, { cwd: fx.repo, env: { ...env, COPILOT_GITHUB_TOKEN: token }, timeoutMs: 45 * 60_000, idleMs: 12 * 60_000, activity: () => lastStep(env) });
    const p = parse(r.stdout);
    return { ...p, raw: `${r.stdout}\n${r.stderr}`, exit: r.code, timedOut: r.timedOut, idled: r.idled };
  },
};

await runSmoke(host, {
  sample: values.sample, model: values.model, turns: Number(values.turns), keep: values.keep,
  secrets: [token], setupFlags: ["--consent-user-settings", "--preview-host", "copilot"],
  ...(values["stop-after"] ? { stopAfter: Number(values["stop-after"]) } : {}),
  ...(values.message ? { message: values.message } : {}),
});
