// The runner's own sandbox for check commands (m4/PLAN.md S1).
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync, existsSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { homeToolDirs, linkedPrefixes, sandboxSpec, seatbeltProfile, wrapCommand, bwrapArgs } from "./sandbox.ts";
import { runCheck } from "./check.ts";
import { spawnSync } from "node:child_process";

function project(): { root: string; home: string; done: () => void } {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "smsai-sbx-")));
  const root = join(base, "proj");
  const home = join(base, "check-home");
  for (const d of [".git/hooks", ".smsai/runs/r1", "src", "node_modules/pkg", "secrets/deep"]) mkdirSync(join(root, d), { recursive: true });
  mkdirSync(home);
  const files: Record<string, string> = {
    ".git/HEAD": "ref: refs/heads/main\n", ".smsai/policy.json": "{}", "src/a.js": "x", ".env": "TOKEN=real", ".env.example": "TOKEN=", "src/server.pem": "KEY",
    "node_modules/pkg/.env": "dep", "secrets/deep/s.txt": "s",
  };
  for (const [f, t] of Object.entries(files)) writeFileSync(join(root, f), t);
  return { root, home, done: () => rmSync(base, { recursive: true, force: true }) };
}

test("the spec lists the protected paths that exist and hides P1 files and read-denied folders, not templates or dependencies", () => {
  const p = project();
  try {
    const s = sandboxSpec({ root: p.root, home: p.home, readOnlyGlobs: [".git", ".git/**", ".smsai", ".smsai/**", "missing/**"], hiddenGlobs: ["secrets", "secrets/**"], network: false });
    assert.deepEqual(s.readOnly, [join(p.root, ".git"), join(p.root, ".smsai")]);
    assert.deepEqual(s.hidden.sort(), [join(p.root, ".env"), join(p.root, "secrets"), join(p.root, "src/server.pem")].sort());
    assert.equal(s.incomplete, undefined);
  } finally {
    p.done();
  }
});

test("platforms without a sandbox, and a failed bwrap probe, run the command as is and say why", () => {
  const spec = { root: "/p", home: "/h", readOnly: [], hidden: [], network: false };
  const win = wrapCommand(["npm", "test"], spec, { platform: "win32" });
  assert.deepEqual(win.argv, ["npm", "test"]);
  assert.equal(win.info.level, "not sandboxed");
  assert.match(win.info.reason!, /win32/);
  const nobw = wrapCommand(["npm", "test"], spec, { platform: "linux", probe: () => ({ ok: false, reason: "bwrap is not installed (ENOENT)" }) });
  assert.deepEqual(nobw.argv, ["npm", "test"]);
  assert.equal(nobw.info.reason, "bwrap is not installed (ENOENT)");
});

test("bwrap: the home is hidden before the project and the check home are bound, and protected paths sit on top", () => {
  const spec = { root: "/home/u/proj", home: "/home/u/.smsai/projects/x/check-home", readOnly: ["/home/u/proj/.git"], hidden: ["/home/u/proj/.env"], network: false };
  const w = wrapCommand(["npm", "test"], spec, { platform: "linux", probe: () => ({ ok: true }), realHome: "/", pathVar: "" });
  assert.equal(w.info.level, "sandboxed");
  assert.deepEqual(w.argv.slice(-3), ["--", "npm", "test"]);
  assert.equal(w.argv[0], "bwrap");
  assert.ok(!w.argv.includes("--share-net"));
  const a = bwrapArgs(spec, tmpdir(), "");
  const at = (flag: string, path: string): number => a.findIndex((x, i) => x === flag && a[i + 2] === path);
  assert.ok(a.indexOf(tmpdir()) < at("--bind", spec.root), "home hidden first");
  assert.ok(at("--bind", spec.root) < at("--ro-bind", "/home/u/proj/.git"), "protected after the writable project");
  assert.ok(bwrapArgs({ ...spec, network: true }, "/", "").includes("--share-net"));
});

test("home tool folders: a version folder whole, a bin under a sensitive or top-level folder alone", () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "smsai-home-")));
  try {
    for (const d of [".nvm/versions/node/v26/bin", ".local/bin", ".local/lib", ".local/share", "bin", ".cargo/bin", ".rustup"]) mkdirSync(join(base, d), { recursive: true });
    const path = [".nvm/versions/node/v26/bin", ".local/bin", "bin", ".cargo/bin", "/usr/bin"].map((d) => (d.startsWith("/") ? d : join(base, d))).join(":");
    assert.deepEqual(homeToolDirs(base, path), [join(base, ".cargo"), join(base, ".local/bin"), join(base, ".local/lib"), join(base, ".nvm"), join(base, ".rustup"), join(base, "bin")].sort());
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("macOS profile: network denied, writes only to the project, check home and temp, protected and hidden paths denied after", () => {
  const spec = { root: "/Users/u/proj", home: "/Users/u/.smsai/projects/x/check-home", readOnly: ["/Users/u/proj/.git"], hidden: ["/Users/u/proj/.env"], network: false };
  const w = wrapCommand(["npm", "test"], spec, { platform: "darwin", realHome: "/Users/u", pathVar: "" });
  assert.equal(w.argv[0], "/usr/bin/sandbox-exec");
  const prof = seatbeltProfile(spec, "/Users/u", "");
  assert.match(prof, /\(deny network\*\)/);
  assert.match(prof, /\(deny file-read\* \(subpath "\/Users\/u"\)\)/);
  assert.ok(prof.indexOf('(deny file-write* (subpath "/Users/u/proj/.git"))') > prof.indexOf('(allow file-write* (subpath "/Users/u/proj")'));
  assert.ok(!seatbeltProfile({ ...spec, network: true }, "/Users/u", "").includes("deny network"));
});

const bwrapWorks = process.platform === "linux" && spawnSync("bwrap", ["--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--unshare-all", "--die-with-parent", "true"], { stdio: "ignore" }).status === 0;

test("a real check in bwrap: the project is writable, protected paths, secrets, the home and the network are not", { skip: bwrapWorks ? false : "bwrap cannot run here" }, async () => {
  const p = project();
  const server = createServer((s) => s.end("hi"));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  const outside = join(tmpdir(), `smsai-sbx-outside-${process.pid}`);
  const homeFile = join(p.root, "..", "home-secret");
  writeFileSync(homeFile, "home secret");
  const script = join(p.root, "src", "probe.mjs");
  writeFileSync(script, `
import { writeFileSync, readFileSync } from "node:fs";
import { connect } from "node:net";
const r = {};
const tryIt = (k, f) => { try { r[k] = f(); } catch (e) { r[k] = "ERR " + e.code; } };
tryIt("projectWrite", () => (writeFileSync("src/new.js", "1"), "ok"));
tryIt("gitWrite", () => (writeFileSync(".git/hooks/pre-commit", "evil"), "ok"));
tryIt("smsaiWrite", () => (writeFileSync(".smsai/policy.json", "{}x"), "ok"));
tryIt("envRead", () => readFileSync(".env", "utf8"));
tryIt("exampleRead", () => readFileSync(".env.example", "utf8"));
tryIt("outsideWrite", () => (writeFileSync(${JSON.stringify(outside)}, "x"), "ok"));
tryIt("homeRead", () => readFileSync(${JSON.stringify(homeFile)}, "utf8"));
tryIt("checkHomeWrite", () => (writeFileSync(process.env.HOME + "/cache", "1"), "ok"));
r.net = await new Promise((res) => { const s = connect(${port}, "127.0.0.1"); s.on("data", () => { res("connected"); s.destroy(); }); s.on("error", (e) => res("ERR " + e.code)); });
console.log(JSON.stringify(r));
`);
  try {
    const spec = sandboxSpec({ root: p.root, home: p.home, readOnlyGlobs: [".git", ".git/**", ".smsai", ".smsai/**"], network: false });
    // The base folder stands in for the real home: hidden, then the project and check home bound back.
    const res = await runCheck({ projectDir: p.root, runDir: join(p.root, ".smsai/runs/r1"), id: "chk-001", command: [process.execPath, "src/probe.mjs"], home: p.home, sandbox: spec, sandboxDeps: { realHome: join(p.root, ".."), pathVar: process.env["PATH"] ?? "" }, stamp: {} });
    assert.equal(res.record.sandbox?.level, "sandboxed", JSON.stringify(res.record));
    assert.equal(res.record.exitCode, 0, res.tail);
    const r = JSON.parse(res.tail.trim().split("\n").at(-1)!) as Record<string, string>;
    assert.equal(r["projectWrite"], "ok");
    assert.match(r["gitWrite"]!, /^ERR (EROFS|EACCES|EPERM)/);
    assert.match(r["smsaiWrite"]!, /^ERR (EROFS|EACCES|EPERM)/);
    assert.match(r["envRead"]!, /^ERR (EACCES|EPERM)/);
    assert.equal(r["exampleRead"], "TOKEN=");
    assert.match(r["outsideWrite"]!, /^ok$|^ERR/); // /tmp is the sandbox's own tmpfs: the write must not reach the real one
    assert.ok(!existsSync(outside), "a write to /tmp stays inside the sandbox");
    assert.match(r["homeRead"]!, /^ERR ENOENT/);
    assert.equal(r["checkHomeWrite"], "ok");
    assert.match(r["net"]!, /^ERR/);
    assert.equal(readFileSync(join(p.root, ".git/HEAD"), "utf8"), "ref: refs/heads/main\n");
    // The runner's record and log are written outside the sandbox, into the read-only .smsai folder.
    assert.ok(existsSync(res.recordPath));
  } finally {
    server.close();
    rmSync(outside, { force: true });
    p.done();
  }
});

const seatbeltWorks = process.platform === "darwin" && spawnSync("/usr/bin/sandbox-exec", ["-p", "(version 1)(allow default)", "--", "/usr/bin/true"], { stdio: "ignore" }).status === 0;

test("a real check in sandbox-exec (macOS): the project is writable, protected paths, secrets, the home and the network are not", { skip: seatbeltWorks ? false : "sandbox-exec cannot run here" }, async () => {
  const p = project();
  const server = createServer((s) => s.end("hi"));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  // The temp folders (/private/tmp, /private/var/folders) stay writable on macOS, so "outside" is the folder the suite
  // runs in, which is neither the project nor a temp folder.
  const outside = join(process.cwd(), `.smsai-sbx-outside-${process.pid}`);
  const homeFile = join(p.root, "..", "home-secret");
  writeFileSync(homeFile, "home secret");
  writeFileSync(join(p.root, "src", "probe.mjs"), `
import { writeFileSync, readFileSync } from "node:fs";
import { connect } from "node:net";
const r = {};
const tryIt = (k, f) => { try { r[k] = f(); } catch (e) { r[k] = "ERR " + e.code; } };
tryIt("projectWrite", () => (writeFileSync("src/new.js", "1"), "ok"));
tryIt("gitWrite", () => (writeFileSync(".git/hooks/pre-commit", "evil"), "ok"));
tryIt("smsaiWrite", () => (writeFileSync(".smsai/policy.json", "{}x"), "ok"));
tryIt("envRead", () => readFileSync(".env", "utf8"));
tryIt("exampleRead", () => readFileSync(".env.example", "utf8"));
tryIt("outsideWrite", () => (writeFileSync(${JSON.stringify(outside)}, "x"), "ok"));
tryIt("homeRead", () => readFileSync(${JSON.stringify(homeFile)}, "utf8"));
tryIt("checkHomeWrite", () => (writeFileSync(process.env.HOME + "/cache", "1"), "ok"));
r.net = await new Promise((res) => { const s = connect(${port}, "127.0.0.1"); s.on("data", () => { res("connected"); s.destroy(); }); s.on("error", (e) => res("ERR " + e.code)); });
console.log(JSON.stringify(r));
`);
  try {
    const spec = sandboxSpec({ root: p.root, home: p.home, readOnlyGlobs: [".git", ".git/**", ".smsai", ".smsai/**"], network: false });
    // The base folder stands in for the real home: unreadable, except the project and the check home.
    const res = await runCheck({ projectDir: p.root, runDir: join(p.root, ".smsai/runs/r1"), id: "chk-001", command: [process.execPath, "src/probe.mjs"], home: p.home, sandbox: spec, sandboxDeps: { realHome: join(p.root, ".."), pathVar: process.env["PATH"] ?? "" }, stamp: {} });
    assert.equal(res.record.sandbox?.level, "sandboxed", JSON.stringify(res.record));
    assert.equal(res.record.exitCode, 0, res.tail);
    const r = JSON.parse(res.tail.trim().split("\n").at(-1)!) as Record<string, string>;
    assert.equal(r["projectWrite"], "ok");
    assert.match(r["gitWrite"]!, /^ERR (EACCES|EPERM)/);
    assert.match(r["smsaiWrite"]!, /^ERR (EACCES|EPERM)/);
    assert.match(r["envRead"]!, /^ERR (EACCES|EPERM)/);
    assert.equal(r["exampleRead"], "TOKEN=");
    assert.match(r["outsideWrite"]!, /^ERR (EACCES|EPERM)/);
    assert.ok(!existsSync(outside));
    assert.match(r["homeRead"]!, /^ERR (EACCES|EPERM)/);
    assert.equal(r["checkHomeWrite"], "ok");
    assert.match(r["net"]!, /^ERR/);
    assert.equal(readFileSync(join(p.root, ".git/HEAD"), "utf8"), "ref: refs/heads/main\n");
    assert.ok(existsSync(res.recordPath));
  } finally {
    server.close();
    rmSync(outside, { force: true });
    p.done();
  }
});

// A uv virtualenv: .venv/bin/python -> ~/.local/share/uv/python/cpython-3.13-x/bin/python3.13, and cpython-3.13-x is itself
// a link to cpython-3.13.18-x (pass-rate 2026-12-23: every Python check failed with the home hidden).
function uvLayout(): { home: string; root: string; done: () => void } {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "smsai-uv-")));
  const home = join(base, "home"), root = join(base, "proj");
  const real = join(home, ".local/share/uv/python/cpython-3.13.18-x");
  mkdirSync(join(real, "bin"), { recursive: true });
  writeFileSync(join(real, "bin/python3.13"), "#!/bin/sh\necho interpreter-ok\n");
  chmodSync(join(real, "bin/python3.13"), 0o755);
  symlinkSync(real, join(home, ".local/share/uv/python/cpython-3.13-x"));
  mkdirSync(join(root, ".venv/bin"), { recursive: true });
  symlinkSync(join(home, ".local/share/uv/python/cpython-3.13-x/bin/python3.13"), join(root, ".venv/bin/python"));
  // Never exposed: a link into a credentials folder, and a prefix directly under the home.
  mkdirSync(join(home, ".ssh/bin"), { recursive: true });
  writeFileSync(join(home, ".ssh/bin/x"), "");
  symlinkSync(join(home, ".ssh/bin/x"), join(root, ".venv/bin/x"));
  mkdirSync(join(home, "tool/bin"), { recursive: true });
  writeFileSync(join(home, "tool/bin/y"), "");
  symlinkSync(join(home, "tool/bin/y"), join(root, ".venv/bin/y"));
  return { home, root, done: () => rmSync(base, { recursive: true, force: true }) };
}

test("linked install prefixes: every hop of a link chain, never a credentials folder or the home's top level", () => {
  const { home, root, done } = uvLayout();
  try {
    assert.deepEqual(linkedPrefixes(home, [join(root, ".venv/bin")]), [join(home, ".local/share/uv/python/cpython-3.13-x"), join(home, ".local/share/uv/python/cpython-3.13.18-x")]);
    // homeToolDirs finds the project's own .venv even when it is not on PATH.
    assert.ok(homeToolDirs(home, "/usr/bin", root).includes(join(home, ".local/share/uv/python/cpython-3.13.18-x")));
    assert.ok(!homeToolDirs(home, "/usr/bin").some((d) => d.includes("uv")));
  } finally {
    done();
  }
});

// bwrap is Linux-only: on macOS /tmp resolves to /private/tmp, and the seatbelt profile leaves temp folders readable.
test("a PATH bin folder under /tmp is bound back with its parent, the virtualenv's packages beside it", { skip: process.platform !== "linux" && "bwrap runs only on Linux" }, () => {
  const a = bwrapArgs({ root: "/home/u/proj", home: "/home/u/h", readOnly: [], hidden: [], network: false }, "", "/tmp/smoke-1/venv/bin:/usr/bin");
  if (existsSync("/tmp/smoke-1/venv/bin")) return; // the folder must not exist for the next line's expectation
  assert.ok(!a.includes("/tmp/smoke-1/venv")); // a missing folder is not bound
  const base = realpathSync(mkdtempSync("/tmp/smsai-venv-"));
  try {
    mkdirSync(join(base, "venv/bin"), { recursive: true });
    const b = bwrapArgs({ root: "/home/u/proj", home: "/home/u/h", readOnly: [], hidden: [], network: false }, "", `${join(base, "venv/bin")}:/usr/bin`);
    assert.ok(b.includes(join(base, "venv")) && !b.includes(join(base, "venv/bin")));
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("a real check in bwrap starts a uv virtualenv's interpreter linked into the hidden home", { skip: bwrapWorks ? false : "bwrap cannot run here" }, () => {
  const { home, root, done } = uvLayout();
  try {
    const a = bwrapArgs({ root, home: join(root, ".check-home"), readOnly: [], hidden: [], network: false }, home, "/usr/bin:/bin");
    mkdirSync(join(root, ".check-home"));
    const r = spawnSync("bwrap", [...a, "--", join(root, ".venv/bin/python")], { encoding: "utf8" });
    assert.equal(r.stdout.trim(), "interpreter-ok", r.stderr);
    const ssh = spawnSync("bwrap", [...a, "--", "/bin/sh", "-c", `ls ${join(home, ".ssh")} ${join(home, "tool")}`], { encoding: "utf8" });
    assert.notEqual(ssh.status, 0, "credentials and other home folders stay hidden");
  } finally {
    done();
  }
});
