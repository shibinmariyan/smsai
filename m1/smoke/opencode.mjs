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

const version = spawnSync("opencode", ["--version"], { encoding: "utf8" }).stdout.trim();
const host = {
  id: "opencode",
  label: "OpenCode",
  hostVersion: version,
  os: `${process.platform} ${spawnSync("uname", ["-r"], { encoding: "utf8" }).stdout.trim()}`,
  models: (m) => ({ strong: m, standard: m, light: m }),
  async turn({ message, sessionId, fx, env, model }) {
    const args = ["run", "--format", "json", "--model", model, "--dir", fx.repo, ...(sessionId ? ["--session", sessionId] : []), message];
    const r = await run("opencode", args, { cwd: fx.repo, env, timeoutMs: 30 * 60_000 });
    const p = parse(r.stdout);
    return { ...p, raw: `${r.stdout}\n${r.stderr}`, exit: r.code, timedOut: r.timedOut };
  },
};

await runSmoke(host, {
  sample: values.sample, model: values.model, turns: Number(values.turns), keep: values.keep,
  ...(values["stop-after"] ? { stopAfter: Number(values["stop-after"]) } : {}),
  ...(values.message ? { message: values.message } : {}),
});
