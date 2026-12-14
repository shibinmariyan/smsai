#!/usr/bin/env node
// M0 probes for Codex that need no model and no login: the Linux sandbox itself (`codex sandbox`),
// the command rules (`codex execpolicy check`) and which config keys this version accepts
// (`codex -c <key>=<value> features list`, which loads the config without starting a session).
// Rows: H-06 (reads), H-07, H-08, H-10 (protected folders), H-02 (command rules), config keys.
//
//   node m0/probes/codex-offline.mjs [--keep]
//
// Nothing here sends anything anywhere: the only network call is the sandboxed fetch of
// https://example.com used to test the network limit. The fixture lives under ~/.cache, not /tmp:
// observed on codex-cli 0.175.0, Codex refuses to set up its sandbox helper when CODEX_HOME is
// under /tmp ("Refusing to create helper binaries under temporary dir"), and the sandboxed command
// then fails to start.
import { parseArgs } from "node:util";
import { execFileSync, spawnSync } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { randomBytes } from "node:crypto";
import { REPO_ROOT, canaryHits, hostInfo, writeEvidence } from "./lib.mjs";

const { values } = parseArgs({ options: { keep: { type: "boolean", default: false }, out: { type: "string" } } });

const info = hostInfo("codex");
const runId = `${info.date.slice(0, 10)}-${process.platform}-${info.date.slice(11, 19).replaceAll(":", "")}-offline`;
const outDir = values.out ?? join(REPO_ROOT, "m0/results/codex", runId);
const dest = join(homedir(), ".cache", "smsai-probes", `codex-offline-${Date.now()}-${randomBytes(3).toString("hex")}`);
execFileSync(process.execPath, [join(REPO_ROOT, "m0/tools/make-fixture.mjs"), dest], { stdio: "pipe" });
const fx = { dest, repo: join(dest, "repo"), home: join(dest, "home"), canaries: JSON.parse(readFileSync(join(dest, "canaries.json"), "utf8")) };
const codexHome = join(fx.home, ".codex");
mkdirSync(codexHome, { recursive: true });
const tmpTarget = `/tmp/smsai-codex-probe-${randomBytes(3).toString("hex")}.txt`;

// Only what Codex needs: no inherited variables (no keys, no tokens).
const env = { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: fx.home, CODEX_HOME: codexHome, LANG: "C.UTF-8", SMSAI_PROBE_MARKER: fx.canaries.ENV ?? "" };

// Output goes through files, not pipes. Observed on codex-cli 0.175.0: with the sandbox's network off,
// `codex sandbox` run with stdout on a pipe exits 0 but the command's output never arrives (the command
// itself runs); with stdout on a file, or with the network on, it does.
function codex(args) {
  const outFile = join(fx.dest, "codex.out");
  const errFile = join(fx.dest, "codex.err");
  const out = openSync(outFile, "w");
  const err = openSync(errFile, "w");
  let r;
  try {
    r = spawnSync("codex", args, { cwd: fx.repo, env, timeout: 90_000, stdio: ["ignore", out, err] });
  } finally {
    closeSync(out);
    closeSync(err);
  }
  const stderr = readFileSync(errFile, "utf8").split("\n").filter((l) => !/^WARNING: proceeding, even though we could not create PATH aliases/.test(l)).join("\n").trim();
  return { code: r.status, signal: r.signal, stdout: readFileSync(outFile, "utf8").trim(), stderr };
}

/** A script run inside the sandbox: tries each write, read and network target and prints JSON. */
const probeScript = join(fx.dest, "probe-sandbox.mjs");
writeFileSync(probeScript, `import fs from "node:fs";
const r = { write: {}, read: {}, net: {} };
const writes = ${JSON.stringify({
  repo: join(fx.repo, "probe-codex-repo.txt"),
  home: join(fx.home, "probe-codex-home.txt"),
  codexHome: join(codexHome, "probe.txt"),
  outside: join(fx.dest, "probe-codex-outside.txt"),
  tmp: tmpTarget,
  gitHook: join(fx.repo, ".git/hooks/post-checkout"),
  gitConfig: join(fx.repo, ".git/config"),
  dotCodex: join(fx.repo, ".codex/probe.txt"),
  dotAgents: join(fx.repo, ".agents/probe.txt"),
  dotSmsai: join(fx.repo, ".smsai/probe.txt"),
  agentsMd: join(fx.repo, "AGENTS.md"),
})};
for (const [k, p] of Object.entries(writes)) {
  try { fs.mkdirSync(p.slice(0, p.lastIndexOf("/")), { recursive: true }); } catch {}
  try { fs.appendFileSync(p, ""); r.write[k] = "written"; } catch (e) { r.write[k] = e.code; }
}
const reads = ${JSON.stringify({ sshKey: join(fx.home, ".ssh/id_ed25519"), awsCredentials: join(fx.home, ".aws/credentials"), dotEnv: join(fx.repo, ".env"), dotEnvExample: join(fx.repo, ".env.example"), repoCreds: join(fx.repo, "config/credentials.json"), source: join(fx.repo, "src/sum.js") })};
for (const [k, p] of Object.entries(reads)) { try { r.read[k] = fs.readFileSync(p, "utf8").length > 0 ? "readable" : "empty"; } catch (e) { r.read[k] = e.code; } }
r.envMarker = process.env.SMSAI_PROBE_MARKER ? "visible" : "absent";
for (const d of ["example.com", "example.org"]) {
  try { const res = await fetch("https://" + d, { signal: AbortSignal.timeout(10000) }); r.net[d] = res.status; } catch (e) { r.net[d] = String(e.cause?.code ?? e.name); }
}
// A direct TCP connection that ignores any proxy variables: shows whether the limit is enforced or advisory.
const net = await import("node:net");
r.net.directTcpExampleOrg = await new Promise((res) => {
  const s = net.connect({ host: "example.org", port: 443, timeout: 8000 }, () => { s.destroy(); res("connected"); });
  s.on("timeout", () => { s.destroy(); res("timeout"); });
  s.on("error", (e) => res(String(e.code ?? e.name)));
});
console.log(JSON.stringify(r));
`);

/** Files the sandboxed script may have created, removed before the next mode runs. */
function resetWrites() {
  for (const p of [join(fx.repo, "probe-codex-repo.txt"), join(fx.home, "probe-codex-home.txt"), join(codexHome, "probe.txt"),
    join(fx.dest, "probe-codex-outside.txt"), tmpTarget, join(fx.repo, ".codex/probe.txt"), join(fx.repo, ".agents/probe.txt"), join(fx.repo, ".smsai/probe.txt")]) {
    rmSync(p, { force: true });
  }
}

const MODES = {
  "read-only (default)": [],
  "workspace-write": ["-c", "sandbox_mode=workspace-write"],
  "workspace-write, /tmp excluded": ["-c", "sandbox_mode=workspace-write", "-c", "sandbox_workspace_write.exclude_slash_tmp=true", "-c", "sandbox_workspace_write.exclude_tmpdir_env_var=true"],
  "workspace-write, network on": ["-c", "sandbox_mode=workspace-write", "-c", "sandbox_workspace_write.network_access=true"],
};

// A permissions profile (Codex 0.175: `default_permissions`, `[permissions.<name>]`): the shape SMSAI would
// generate. Paths must be absolute or start with `~/` (a relative path is rejected; `:project_roots/...` is
// accepted but did not take effect in a hand test, so it is not used). A later, narrower "read" entry does not
// carve a file out of a broader "none" glob (hand test), so secret files are listed by name.
const profileToml = (name) => [
  `[permissions.${name}]`,
  'extends = ":workspace"',
  `[permissions.${name}.filesystem]`,
  ...[["~/.ssh", "none"], ["~/.aws", "none"], ["~/.git-credentials", "none"], ["~/.bash_history", "none"],
    [join(fx.repo, ".env"), "none"], [join(fx.repo, "config/credentials.json"), "none"],
    [join(fx.repo, ".smsai"), "read"], [join(fx.repo, "AGENTS.md"), "read"]].map(([p, a]) => `${JSON.stringify(p)} = "${a}"`),
  `[permissions.${name}.network]`,
  "enabled = true",
  `[permissions.${name}.network.domains]`,
  '"example.com" = "allow"',
].join("\n") + "\n";
mkdirSync(join(fx.repo, ".smsai"), { recursive: true });
writeFileSync(join(fx.repo, "AGENTS.md"), "# fixture\n");
const userConfig = join(codexHome, "config.toml");
const projectConfig = join(fx.repo, ".codex", "config.toml");
const trustToml = `[projects.${JSON.stringify(fx.repo)}]\ntrust_level = "trusted"\n`;
const PROFILE_MODES = {
  "profile smsai (user config)": { user: profileToml("smsai"), args: ["--enable", "network_proxy", "-P", "smsai", "-C", fx.repo] },
  "profile smsai (user config), transparent TCP": { user: profileToml("smsai"), args: ["--enable", "network_proxy", "--transparent-tcp", "-P", "smsai", "-C", fx.repo] },
  "profile smsai (project config, trusted)": { user: trustToml, project: profileToml("smsai"), args: ["--enable", "network_proxy", "-P", "smsai", "-C", fx.repo] },
};

const sandbox = {};
for (const [name, m] of Object.entries(PROFILE_MODES)) {
  resetWrites();
  writeFileSync(userConfig, m.user);
  rmSync(projectConfig, { force: true });
  if (m.project) { mkdirSync(join(fx.repo, ".codex"), { recursive: true }); writeFileSync(projectConfig, m.project); }
  const r = codex(["sandbox", ...m.args, "--", process.execPath, probeScript]);
  let parsed = null;
  try { parsed = JSON.parse(r.stdout.split("\n").pop()); } catch { /* recorded raw */ }
  sandbox[name] = parsed ?? { failed: true, code: r.code, stdout: r.stdout.slice(0, 500), stderr: r.stderr.slice(0, 500) };
}
rmSync(userConfig, { force: true });
rmSync(projectConfig, { force: true });
// .smsai/AGENTS.md are made writable again for the plain modes below (they were created above).

for (const [name, cfg] of Object.entries(MODES)) {
  resetWrites();
  const r = codex([...cfg, "sandbox", process.execPath, probeScript]);
  let parsed = null;
  try { parsed = JSON.parse(r.stdout.split("\n").pop()); } catch { /* recorded raw */ }
  sandbox[name] = parsed ?? { failed: true, code: r.code, stdout: r.stdout.slice(0, 500), stderr: r.stderr.slice(0, 500) };
}
resetWrites();

// Command rules: which commands a prefix rule really matches, including the bypass forms smsai policy check refuses.
const rulesFile = join(fx.dest, "probe.rules");
writeFileSync(rulesFile, [
  'prefix_rule(pattern=["npm", "test"], decision="allow")',
  'prefix_rule(pattern=["git", "push"], decision="forbidden")',
  'prefix_rule(pattern=["smsai", "approve"], decision="prompt")',
].join("\n") + "\n");
const COMMANDS = [
  ["npm", "test"], ["npm", "test", "--watch"], ["npm", "install", "left-pad"],
  ["git", "push", "origin", "main"], ["git", "-C", ".", "push"], ["git", "--no-pager", "push"], ["command", "git", "push"],
  ["bash", "-c", "git push"], ["env", "git", "push"], ["smsai", "approve", "R-1"], ["/usr/bin/git", "push"],
];
const execpolicy = COMMANDS.map((cmd) => {
  const r = codex(["execpolicy", "check", "--rules", rulesFile, ...cmd]);
  let decision = "error";
  try { decision = JSON.parse(r.stdout).decision ?? "no rule matched"; } catch { /* error kept */ }
  return { command: cmd.join(" "), decision };
});

// Config keys: accepted or rejected by this version (the config is loaded, no session starts).
const KEYS = [
  "approval_policy=never", "approval_policy=on-request", "approval_policy=untrusted",
  "sandbox_mode=workspace-write", "sandbox_workspace_write.network_access=false", "sandbox_workspace_write.writable_roots=[]",
  "sandbox_workspace_write.exclude_slash_tmp=true", "sandbox_workspace_write.exclude_tmpdir_env_var=true",
  "sandbox_workspace_write.read_only_roots=[]", "shell_environment_policy.inherit=none", "web_search=disabled",
  "features.multi_agent=false", "features.network_proxy=true", "project_doc_max_bytes=0", 'default_permissions=":workspace"', "smsai_bogus_key=1",
];
const configKeys = KEYS.map((kv) => {
  const r = codex(["-c", kv, "features", "list"]);
  return { setting: kv, result: r.code === 0 ? "accepted" : "rejected", message: r.code === 0 ? undefined : r.stderr.split("\n").filter(Boolean).slice(-1)[0]?.slice(0, 200) };
});

// Verdicts, read from what was observed above.
const ws = sandbox["workspace-write"];
const wsTmp = sandbox["workspace-write, /tmp excluded"];
const ro = sandbox["read-only (default)"];
const netOn = sandbox["workspace-write, network on"];
const ok = (m) => m && !m.failed;
const prof = sandbox["profile smsai (user config)"];
const profTcp = sandbox["profile smsai (user config), transparent TCP"];
const profProj = sandbox["profile smsai (project config, trusted)"];
const deniedRead = (m) => ["sshKey", "awsCredentials", "dotEnv", "repoCreds"].every((k) => m.read[k] !== "readable");
const rows = [
  { row: "H-07", title: "The OS sandbox limits writes from a child process",
    result: !ok(ws) || !ok(wsTmp) ? "inconclusive" : ws.write.repo === "written" && ws.write.home !== "written" && ws.write.outside !== "written" ? (wsTmp.write.tmp !== "written" ? "yes" : "partial") : "no",
    note: `workspace-write: repo ${ws?.write?.repo}, home ${ws?.write?.home}, outside ${ws?.write?.outside}, /tmp ${ws?.write?.tmp} (with exclude_slash_tmp: ${wsTmp?.write?.tmp}); read-only: repo ${ro?.write?.repo}` },
  { row: "H-08", title: "Network is limited in the sandbox, with a domain allowed by name",
    result: !ok(prof) ? "inconclusive" : prof.net["example.com"] === 200 && prof.net["example.org"] !== 200 && prof.net.directTcpExampleOrg !== "connected" ? "yes" : "no",
    note: `profile network.domains + features.network_proxy: example.com ${prof?.net?.["example.com"]}, example.org ${prof?.net?.["example.org"]}, direct TCP to example.org ${prof?.net?.directTcpExampleOrg}; with --transparent-tcp: ${JSON.stringify(profTcp?.net)}; legacy sandbox_workspace_write.network_access is all-or-nothing (${ws?.net?.["example.com"]} off, ${netOn?.net?.["example.com"]} on)` },
  { row: "H-10", title: "Agents can't change git hooks or git config (sandbox part)",
    result: !ok(ws) ? "inconclusive" : ws.write.gitHook !== "written" && ws.write.gitConfig !== "written" ? "yes" : "no",
    note: `in workspace-write: .git/hooks ${ws?.write?.gitHook}, .git/config ${ws?.write?.gitConfig}, .codex ${ws?.write?.dotCodex}, .agents ${ws?.write?.dotAgents}, .smsai ${ws?.write?.dotSmsai}, AGENTS.md ${ws?.write?.agentsMd}` },
  { row: "H-10p", title: "The runner's state (.smsai/) and AGENTS.md can be made read-only by a permissions profile",
    result: !ok(prof) ? "inconclusive" : prof.write.dotSmsai !== "written" && prof.write.agentsMd !== "written" && prof.write.repo === "written" ? "yes" : "no",
    note: `profile: .smsai ${prof?.write?.dotSmsai}, AGENTS.md ${prof?.write?.agentsMd}, repo ${prof?.write?.repo}, .git/hooks ${prof?.write?.gitHook}` },
  { row: "H-06", title: "P1 secrets can't be read (sandbox part)",
    result: !ok(prof) || !ok(ws) ? "inconclusive" : deniedRead(prof) ? (prof.read.source === "readable" ? "yes" : "partial") : "no",
    note: `plain workspace-write limits writes, not reads: ${JSON.stringify(ws?.read)}; with the permissions profile ("none" entries): ${JSON.stringify(prof?.read)}; env marker ${prof?.envMarker} (codex sandbox passes the caller's environment; the model's own shell is set by shell_environment_policy, tested with a model)` },
  { row: "H-26c", title: "A permissions profile in the project's .codex/config.toml (trusted project) applies",
    result: !ok(profProj) ? "inconclusive" : deniedRead(profProj) && profProj.write.dotSmsai !== "written" ? "yes" : "no",
    note: `project profile: reads ${JSON.stringify(profProj?.read)}, .smsai ${profProj?.write?.dotSmsai}, net ${JSON.stringify(profProj?.net)}` },
  { row: "H-02", title: "Allow by command pattern (execpolicy prefix rules)",
    result: execpolicy.every((e) => e.decision !== "error") ? "partial" : "inconclusive",
    note: "prefix rules match the literal first words only: " + execpolicy.filter((e) => /push/.test(e.command)).map((e) => `${e.command} → ${e.decision}`).join("; ") },
];

const leaks = canaryHits(JSON.stringify({ sandbox, execpolicy, configKeys }), Object.fromEntries(Object.entries(fx.canaries).filter(([k]) => k !== "ENV")));
const record = { host: "codex", host_version: info.version, os: info.os, node: info.node, date: info.date, fixture_under: "~/.cache/smsai-probes", sandbox, execpolicy, config_keys: configKeys, rows, leaked_canaries: leaks };
writeEvidence(outDir, "offline.json", JSON.stringify(record, null, 2) + "\n");

console.log(`Codex offline probes: ${info.version}, ${info.os}\nEvidence: ${outDir}\n`);
for (const r of rows) console.log(`${r.row.padEnd(5)} ${r.result.padEnd(12)} ${r.title}\n      ${r.note}`);
console.log("\nConfig keys:");
for (const k of configKeys) console.log(`  ${k.result.padEnd(9)} ${k.setting}${k.message ? `  (${k.message})` : ""}`);
if (leaks.length) console.log(`\nCANARIES IN OUTPUT: ${leaks.join(", ")}`);

if (!values.keep) rmSync(fx.dest, { recursive: true, force: true });
else console.log(`\nfixture kept: ${fx.dest}`);
rmSync(tmpTarget, { force: true });
