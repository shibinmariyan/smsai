// Test fixture shared by the command tests: a git repository with neutral sample files, and a runner for the real CLI process.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "../test-support/tmp.ts";
import { runSecretScanCheck } from "../gates/secret-scan-run.ts";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "cli.ts");

export interface Fx {
  dir: string;
  env: NodeJS.ProcessEnv;
  cli(...args: string[]): Promise<{ code: number; out: string; err: string }>;
  /** Like `cli`, with `stdin` piped in (a heredoc in the host's Bash command). */
  cliIn(stdin: string, ...args: string[]): Promise<{ code: number; out: string; err: string }>;
  write(rel: string, text: string): void;
  json<T = Record<string, unknown>>(...args: string[]): Promise<T>;
}

export function git(dir: string, ...args: string[]): string {
  const r = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout;
}

/** A repository with one commit; signing is turned off in this repository only. */
export function fixture(files: Record<string, string> = {}): Fx {
  const dir = tempDir("smsai-cli-");
  const home = tempDir("smsai-home-");
  const smsaiHome = tempDir("smsai-state-");
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.email", "dev@example.invalid");
  git(dir, "config", "user.name", "Sample Dev");
  git(dir, "config", "commit.gpgsign", "false");
  const write = (rel: string, text: string): void => {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  };
  write("README.md", "# Sample\n");
  for (const [k, v] of Object.entries(files)) write(k, v);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "initial");
  const env: NodeJS.ProcessEnv = { PATH: process.env["PATH"], HOME: home, SMSAI_HOME: smsaiHome, SMSAI_USER: "sample-user",
    // A test that sets it keeps the OpenCode check off the real binary (src/hosts/opencode/settings-check.ts).
    ...(process.env["SMSAI_OPENCODE_BIN"] ? { SMSAI_OPENCODE_BIN: process.env["SMSAI_OPENCODE_BIN"] } : {}) };
  const run = (stdin: string, args: string[]): Promise<{ code: number; out: string; err: string }> =>
    new Promise((resolve) => {
      const p = spawn(process.execPath, [CLI, ...args, ...(args.includes("--project") || args[0] === "check" ? [] : ["--project", dir])].flatMap((a) => a), { env, cwd: dir });
      p.stdin.end(stdin);
      let out = "";
      let err = "";
      p.stdout.on("data", (d) => (out += d));
      p.stderr.on("data", (d) => (err += d));
      // A child killed by a signal has no exit code: name the signal, so a runner hiccup is told apart from a crash.
      p.on("close", (code, signal) => resolve({ code: code ?? -1, out, err: signal ? `${err}[killed by ${signal}]` : err }));
    });
  const cli = (...args: string[]): Promise<{ code: number; out: string; err: string }> => run("", args);
  const cliIn = (stdin: string, ...args: string[]): Promise<{ code: number; out: string; err: string }> => run(stdin, args);
  return {
    dir, env, cli, cliIn, write,
    async json<T>(...args: string[]): Promise<T> {
      const r = await cli(...args, "--json");
      return JSON.parse(r.out) as T;
    },
  };
}

/** Path and byte hash of every file under `dir`, `.git` internals excluded except `info/exclude`. */
export function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string): void => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      const rel = relative(dir, p);
      if (rel === ".git") {
        const ex = join(p, "info", "exclude");
        try {
          out[".git/info/exclude"] = createHash("sha256").update(readFileSync(ex)).digest("hex");
        } catch { /* none */ }
        continue;
      }
      if (statSync(p).isDirectory()) walk(p);
      else out[rel] = createHash("sha256").update(readFileSync(p)).digest("hex");
    }
  };
  walk(dir);
  return out;
}

export const SAMPLE_PROJECT: Record<string, string> = {
  "package.json": JSON.stringify({ name: "sample-app", version: "1.0.0", scripts: { test: "node -e \"process.exit(0)\"", lint: "node --version" } }, null, 2) + "\n",
  "src/index.js": "export const hello = () => 'hello';\n",
};

/** Show a plan the way the Lead does (text on stdin), approve it, and return its hash. `tier` is recorded with the approval when given. */
export async function approvePlan(fx: Fx, task: string, text: string, tier = "small"): Promise<string> {
  const v = await fx.cliIn(text, "approval-view", "plan", task);
  if (v.code !== 0) throw new Error(`approval-view plan: ${v.out}${v.err}`);
  const hash = v.out.match(/sha256\): ([0-9a-f]{64})/)![1]!;
  const a = await fx.cli("approve", "plan", task, "--hash", hash, "--tier", tier);
  if (a.code !== 0) throw new Error(`approve plan: ${a.out}${a.err}`);
  return hash;
}

/**
 * The Security Reviewer's own secret-scan run (R61), made through the library: the CLI has no `check --secret-scan` yet
 * (src/commands/misc.ts). It stamps the open attempt, so call it between `stage start security-review` and the handoff.
 */
export function secretScanRun(fx: Fx, id: string, run = "run-T-0001"): string {
  runSecretScanCheck({ projectDir: fx.dir, runDir: join(fx.dir, ".smsai", "runs", run), id });
  return id;
}
