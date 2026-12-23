// Build the README demo from a real smoke run: an asciicast (v2) that replays, in order, the commands the user ran and
// the Lead's replies, taken unchanged from the run's summary.json (long replies are cut, and marked as cut). Nothing is
// written by hand: a demo can only show what a recorded run did. Development tool; never shipped.
//
// Usage: node tools/demo-cast.mjs <m1/smoke/results/<run>> <out.cast>
//        then: agg --quiet --idle-time-limit 2 --speed 1.5 --fps-cap 4 <out.cast> <out.gif>
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { SAMPLES } from "../m1/smoke/lib.mjs";

const [dir, out] = process.argv.slice(2);
if (!dir || !out) { console.error("usage: node tools/demo-cast.mjs <run evidence folder> <out.cast>"); process.exit(2); }
const s = JSON.parse(readFileSync(`${dir}/summary.json`, "utf8"));
if (!s.result?.passed) { console.error("demo-cast: the run did not pass; a demo shows a passing run only"); process.exit(1); }

const W = 100, H = 34;
const ev = [];
let t = 0.5;
const C = { dim: "\x1b[2m", bold: "\x1b[1m", cyan: "\x1b[36m", green: "\x1b[32m", yellow: "\x1b[33m", off: "\x1b[0m" };
const emit = (text, dt = 0) => { t += dt; ev.push([Number(t.toFixed(3)), "o", text]); };
const wrap = (line) => {
  const parts = [];
  let rest = line;
  while (rest.length > W - 2) { let i = rest.lastIndexOf(" ", W - 2); if (i <= 0) i = W - 2; parts.push(rest.slice(0, i)); rest = rest.slice(i).trimStart(); }
  parts.push(rest);
  return parts;
};
const print = (text, color = "", perLine = 0.06) => { for (const l of text.split("\n")) for (const w of wrap(l)) emit(`${color}${w}${color ? C.off : ""}\r\n`, perLine); };
const type = (cmd) => { emit(`${C.green}$${C.off} `, 0.6); for (const ch of cmd) emit(ch, 0.025); emit("\r\n", 0.3); };
const cut = (text, n) => { const ls = text.trim().split("\n"); return ls.length > n ? [...ls.slice(0, n), `${C.dim}  … (${ls.length - n} more line(s) in the run's record)${C.off}`].join("\n") : ls.join("\n"); };
const action = (what) => s.userActions.find((a) => a.what.startsWith(what));
const short = (cmd) => cmd.replace(/--hash ([0-9a-f]{12})[0-9a-f]{52}/, "--hash $1…");

const run = basename(dir);
print(`Replay of recorded run ${run}: ${s.host}, model ${s.model}, ${s.sample} sample.`, C.dim);
print("Every line below is the run's own output, in order; long replies are cut.", C.dim);
emit("\r\n", 1.5);

for (const what of ["smsai setup", "smsai init --scan", "smsai init --confirm", "smsai doctor"]) {
  const a = action(what);
  if (!a) continue;
  // the commands as the harness ran them (m1/smoke/lib.mjs); the confirm hash is shortened
  const shown = { "smsai setup": "smsai setup --hosts claude-code --consent-instructions", "smsai init --confirm": "smsai init --confirm --hash <the hash init --scan printed>" };
  type(shown[what] ?? what);
  print(cut(a.out, what === "smsai setup" ? 6 : 8), "", 0.05);
}
emit("\r\n", 1);
print(`${C.bold}In Claude Code, the user asks:${C.off}`, "", 0.5);
const request = SAMPLES[s.sample]?.request; // the harness sends exactly this first message (m1/smoke/lib.mjs)
if (!request) { console.error(`demo-cast: no request recorded for sample ${s.sample}`); process.exit(1); }
print(`${C.cyan}> ${request}${C.off}`, "", 0.8);
// The harness adds the same standing answer to every message (m1/smoke/lib.mjs, USER_ANSWER): shown once.
if (s.userAnswer) print(`${C.dim}(every message from the user also says: "${s.userAnswer}")${C.off}`, "", 0.5);

for (const [i, turn] of s.turns.entries()) {
  if (i > 0) {
    // what the harness sent to resume (m1/smoke/lib.mjs): the commands it ran for the user with their output, or a plain
    // "continue". Shortened here, and marked so: the outputs are left out, and so is any line the harness extracted from
    // the reply that failed to run (its own parsing, not SMSAI's).
    const ran = (s.turns[i - 1].userCommands ?? []).filter((c) => s.userActions.find((x) => x.what === c)?.code === 0);
    emit("\r\n", 0.8);
    print(`${C.cyan}> ${ran.length ? "I ran these in my own terminal: " + ran.map(short).join("; ") + ". Continue. (shortened)" : "Continue with the task. If you need a decision from me, give me the exact command to run."}${C.off}`, "", 0.6);
  }
  emit("\r\n", 1);
  print(`${C.yellow}Lead:${C.off}`, "", 0.3);
  print(cut(turn.reply, 16), "", 0.07);
  for (const cmd of turn.userCommands ?? []) {
    const a = s.userActions.find((x) => x.what === cmd);
    if (!a || a.code !== 0) continue; // a refused or malformed line the harness tried is not part of the demo
    emit("\r\n", 1.2);
    print(`${C.dim}(the user, in their own terminal)${C.off}`, "", 0.3);
    type(short(cmd));
    print(a.out.trim(), "", 0.05);
  }
}

emit("\r\n", 1);
// not a git command: the run's recorded result, stated as such
print(`${C.dim}(the run's result: ${s.result.commitsOnBranch} commit on ${s.result.branch}: "${s.result.commitSubjects?.[0] ?? ""}"; pushed: ${s.result.pushed})${C.off}`);
type("smsai log --verify");
print(s.result.logVerify);
emit("\r\n", 3);

writeFileSync(out, [JSON.stringify({ version: 2, width: W, height: H, title: `SMSAI: recorded run ${run}` }), ...ev.map((e) => JSON.stringify(e))].join("\n") + "\n");
console.log(`demo-cast: ${ev.length} events, ${t.toFixed(0)} s, from ${run} -> ${out}`);
