// Release gate 2 (plan section 11; working rule 6): N real-model runs per host, sample and model, one after another,
// with the smoke harness. Every run is kept (pass or fail) and the tally is reported with a 95% Wilson interval.
// N and the models are fixed before the runs (decision V5: 10 on a cheap model and 10 on a stronger one, per sample).
// Development tool; never shipped. It plays no part in a run: it only starts the harness and reads its last line.
//
// Usage (from the smsai-v2 root):
//   node tools/pass-rate.mjs --host claude-code --samples js,py --models haiku,sonnet --runs 10 --use-login
//   node tools/pass-rate.mjs --host codex --samples js,py --models <cheap>,<strong> --runs 10 --use-login
// Resumable: the tally file is read first and a cell (sample, model) already holding N runs is not run again.
// Counting rule, fixed before any run: a run whose host provider failed (the harness records summary.hostError: a usage
// limit, an outage) is void: kept in the file, not counted, and run again; three voids in a row stop the batch. Every
// other failure counts, including a harness error.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { parseArgs } from "node:util";

const { values: v } = parseArgs({ options: {
  host: { type: "string" }, samples: { type: "string", default: "js,py" }, models: { type: "string" },
  runs: { type: "string", default: "10" }, "use-login": { type: "boolean", default: false }, out: { type: "string" },
} });
const HARNESS = { "claude-code": "m1/smoke/claude-code.mjs", codex: "m1/smoke/codex.mjs", opencode: "m1/smoke/opencode.mjs" };
const harness = HARNESS[v.host];
if (!harness || !v.models) { console.error("usage: --host claude-code|codex|opencode --models a,b [--samples js,py] [--runs 10] [--use-login]"); process.exit(2); }
const N = Number(v.runs);
const out = v.out ?? `m4/pass-rate/${v.host}.json`;
mkdirSync(out.slice(0, out.lastIndexOf("/")), { recursive: true });
const tally = existsSync(out) ? JSON.parse(readFileSync(out, "utf8")) : { host: v.host, planned: { runs: N, models: v.models.split(","), samples: v.samples.split(",") }, runs: [] };

/** 95% Wilson score interval for k passes out of n. */
export function wilson(k, n, z = 1.96) {
  if (n === 0) return [0, 1];
  const p = k / n, d = 1 + z * z / n, c = p + z * z / (2 * n), m = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n));
  return [Math.max(0, (c - m) / d), Math.min(1, (c + m) / d)];
}
const save = () => {
  const cells = {};
  for (const r of tally.runs) { const k = `${r.sample}/${r.model}`; (cells[k] ??= { pass: 0, n: 0 }); cells[k].n++; if (r.pass) cells[k].pass++; }
  for (const c of Object.values(cells)) c.wilson95 = wilson(c.pass, c.n).map((x) => Number(x.toFixed(3)));
  const all = tally.runs.length, pass = tally.runs.filter((r) => r.pass).length;
  tally.summary = { cells, total: { pass, n: all, wilson95: wilson(pass, all).map((x) => Number(x.toFixed(3))) } };
  writeFileSync(out, JSON.stringify(tally, null, 2) + "\n");
};

let voids = 0;
for (const sample of v.samples.split(",")) for (const model of v.models.split(",")) {
  while (tally.runs.filter((r) => r.sample === sample && r.model === model).length < N) {
    const i = tally.runs.filter((r) => r.sample === sample && r.model === model).length + 1;
    const args = [harness, "--sample", sample, "--model", model, ...(v["use-login"] ? ["--use-login"] : [])];
    const started = new Date().toISOString();
    const r = spawnSync(process.execPath, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    const last = (r.stdout ?? "").trim().split("\n").filter((l) => l.startsWith("result: ")).at(-1) ?? "";
    const evidence = last.match(/evidence (\S+)/)?.[1] ?? null;
    let hostError = null;
    try { hostError = evidence ? JSON.parse(readFileSync(`${evidence}/summary.json`, "utf8")).hostError ?? null : null; } catch { /* no summary: counts */ }
    const run = { sample, model, i, started, pass: last.startsWith("result: PASS"), exit: r.status, result: last || `no result line (exit ${r.status}): ${(r.stderr ?? "").trim().split("\n").at(-1) ?? ""}`, evidence };
    if (hostError) {
      (tally.void ??= []).push({ ...run, hostError });
      save();
      console.log(`${v.host} ${sample}/${model} #${i}: VOID (host provider failed: ${hostError})`);
      voids++;
      if (voids >= 3) { console.log("three voids in a row: stopping; resume later"); process.exit(3); }
      continue;
    }
    voids = 0;
    tally.runs.push(run);
    save();
    console.log(`${v.host} ${sample}/${model} #${i}: ${run.pass ? "PASS" : "FAIL"}  ${run.result}`);
  }
}
save();
console.log(JSON.stringify(tally.summary, null, 2));
