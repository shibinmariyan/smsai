// Setup, sync, uninstall and the install check (plan section 7; R23, R53, R54). Host adapters supply what each
// host needs on disk; this module decides what is safe to write and records it in `.smsai/generated.lock`.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stringifyJson } from "../core/json-file.ts";
import { assertValid } from "../config/schema.ts";
import { DEFAULT_DOCS_DIR, SMSAI_JSON_SCHEMA, loadSmsaiConfig, type SmsaiConfig } from "../config/smsai-json.ts";
import { reconcile } from "./engine.ts";
import { gitDir, readText } from "./fsutil.ts";
import { readLock, writeLock } from "./lock.ts";
import { LOCK_PATH, SetupError, type Conflict, type Desired, type FileSpec, type GeneratedLock, type Mode, type Plan } from "./types.ts";

export * from "./types.ts";
export { reconcile, lineDiff, localExcludeBlock, type ReconcileOptions } from "./engine.ts";
export { readLock, writeLock } from "./lock.ts";

export interface HostContext {
  projectDir: string;
  mode: Mode;
  /** Read a project-relative file: `.smsai/` sources not yet written (setup) come from the seed. */
  read(rel: string): string | null;
  /** The user agreed to one marked import block in the project's instruction file (committed mode only). */
  consentInstructionFile: boolean;
}
export interface HostAdapter { id: string; generate(ctx: HostContext): Desired }

export interface SetupOptions {
  projectDir: string;
  mode: Mode;
  /** The full list of hosts after this call (`--add` and `--remove` are the caller's list arithmetic). */
  hosts: string[];
  adapters: HostAdapter[];
  version: string;
  consentInstructionFile?: boolean;
  /** Project-relative `.smsai/...` files to create if absent: default config and agent cards. */
  seed?: Record<string, string>;
  overwrite?: ReadonlySet<string>;
  dryRun?: boolean;
}
export interface SetupResult { plan: Plan; applied: boolean; lock: GeneratedLock | null }

const TEMPLATES = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "templates");

/** Default `.smsai/` files from `templates/config/*.json` and (when present) `templates/agents/*.md`. */
export function defaultSeed(templates: string = TEMPLATES): Record<string, string> {
  const seed: Record<string, string> = {};
  for (const [dir, dest] of [["config", ".smsai"], ["agents", ".smsai/agents"]] as const) {
    const d = join(templates, dir);
    if (!existsSync(d)) continue;
    for (const f of readdirSync(d).sort()) {
      if (dir === "config" ? f.endsWith(".json") : f.endsWith(".md")) seed[`${dest}/${f}`] = readText(join(d, f)) ?? "";
    }
  }
  return seed;
}

const stopped = (conflicts: Conflict[]): boolean => conflicts.some((c) => c.severity === "stop");

function modeConflicts(root: string, mode: Mode, lock: GeneratedLock | null): Conflict[] {
  if (mode !== "local") return [];
  if (!gitDir(root)) return [{ severity: "stop", rule: "mode", target: ".git", message: "local mode needs a git repository (.git/info/exclude); this folder is not one" }];
  const r = spawnSync("git", ["-C", root, "ls-files", "--", ".smsai"], { encoding: "utf8" });
  if (r.status === 0 && r.stdout.trim() !== "") {
    return [{ severity: "stop", rule: "mode", target: ".smsai", message: `local mode is refused: .smsai/ is committed in this repository (${lock?.mode === "local" ? "now tracked" : "teammates have it"}); use committed mode, or remove it from git first` }];
  }
  return [];
}

function configContent(root: string, opts: { mode: Mode; hosts: string[]; version: string }): string {
  const file = join(root, ".smsai", "smsai.json");
  const base: SmsaiConfig = existsSync(file)
    ? loadSmsaiConfig(file)
    : { schema: 1, smsai_version: opts.version, requires: `>=${opts.version},<${Number(opts.version.split(".")[0]) + 1}`, mode: opts.mode, hosts: [], docs: opts.mode === "local" ? ".smsai/docs/" : DEFAULT_DOCS_DIR, budgets: {}, skills: {} };
  const cfg: SmsaiConfig = { ...base, smsai_version: opts.version, mode: opts.mode, hosts: opts.hosts };
  assertValid(SMSAI_JSON_SCHEMA, cfg, file);
  return stringifyJson(cfg);
}

function collect(root: string, adapters: HostAdapter[], hosts: string[], ctx: Omit<HostContext, "projectDir">): Desired {
  const out: Desired = { files: [], entries: [], blocks: [] };
  for (const id of hosts) {
    const a = adapters.find((x) => x.id === id);
    if (!a) throw new SetupError(`unknown host "${id}"; known: ${adapters.map((x) => x.id).join(", ") || "(none)"}`);
    const d = a.generate({ projectDir: root, ...ctx });
    out.files.push(...d.files);
    out.entries.push(...d.entries);
    out.blocks.push(...d.blocks);
  }
  return out;
}

/** Create or change an installation. `dryRun` returns the plan (the diff to show) and writes nothing. */
export function setupProject(o: SetupOptions): SetupResult {
  const root = o.projectDir;
  const lock = readLock(root);
  const seed = o.seed ?? {};
  const conflicts = modeConflicts(root, o.mode, lock);
  if (stopped(conflicts)) return { plan: { actions: [], conflicts }, applied: false, lock };
  const read = (rel: string): string | null => readText(join(root, rel)) ?? seed[rel] ?? null;
  const desired = collect(root, o.adapters, o.hosts, { mode: o.mode, read, consentInstructionFile: o.consentInstructionFile === true && o.mode === "committed" });
  const files: FileSpec[] = [
    ...Object.entries(seed).map(([path, content]): FileSpec => ({ path, content, role: "source" })),
    { path: ".smsai/smsai.json", content: configContent(root, { mode: o.mode, hosts: o.hosts, version: o.version }), role: "config" },
    ...desired.files,
  ];
  const r = reconcile({ root, mode: o.mode, hosts: o.hosts, desired: { ...desired, files }, lock, dryRun: o.dryRun === true, ...(o.overwrite ? { overwrite: o.overwrite } : {}) });
  const ok = !stopped(r.plan.conflicts);
  if (ok && o.dryRun !== true && r.lock) writeLock(root, r.lock);
  return { plan: r.plan, applied: ok && o.dryRun !== true, lock: r.lock };
}

export interface SyncOptions {
  projectDir: string;
  adapters: HostAdapter[];
  overwrite?: ReadonlySet<string>;
  dryRun?: boolean;
  consentInstructionFile?: boolean;
}

function desiredFromDisk(o: SyncOptions, lock: GeneratedLock): { cfg: SmsaiConfig; desired: Desired } {
  const cfg = loadSmsaiConfig(join(o.projectDir, ".smsai", "smsai.json"));
  const consent = o.consentInstructionFile ?? lock.blocks.some((b) => b.id !== "exclude");
  const desired = collect(o.projectDir, o.adapters, cfg.hosts, {
    mode: cfg.mode, read: (rel) => readText(join(o.projectDir, rel)), consentInstructionFile: consent && cfg.mode === "committed",
  });
  return { cfg, desired: { ...desired, files: desired.files.filter((f) => f.role === "generated") } };
}

/** Regenerate every host's files from `.smsai/`. Idempotent; edited files are skipped unless named in `overwrite`. */
export function syncProject(o: SyncOptions): SetupResult {
  const lock = readLock(o.projectDir);
  if (!lock) throw new SetupError(`${LOCK_PATH} not found: run \`smsai setup\` first`);
  const { cfg, desired } = desiredFromDisk(o, lock);
  const conflicts = modeConflicts(o.projectDir, cfg.mode, lock);
  if (stopped(conflicts)) return { plan: { actions: [], conflicts }, applied: false, lock };
  const r = reconcile({ root: o.projectDir, mode: cfg.mode, hosts: cfg.hosts, desired, lock, dryRun: o.dryRun === true, ...(o.overwrite ? { overwrite: o.overwrite } : {}) });
  const ok = !stopped(r.plan.conflicts);
  if (ok && o.dryRun !== true && r.lock) writeLock(o.projectDir, r.lock);
  return { plan: r.plan, applied: ok && o.dryRun !== true, lock: r.lock };
}

/** Remove exactly what generated.lock lists. */
export function uninstallProject(o: { projectDir: string; dryRun?: boolean }): SetupResult {
  const lock = readLock(o.projectDir);
  if (!lock) throw new SetupError(`${LOCK_PATH} not found: nothing to uninstall`);
  const r = reconcile({ root: o.projectDir, mode: lock.mode, hosts: lock.hosts, desired: { files: [], entries: [], blocks: [] }, lock, dryRun: o.dryRun === true, uninstall: true });
  return { plan: r.plan, applied: !stopped(r.plan.conflicts) && o.dryRun !== true, lock: r.lock };
}

export interface InstallFinding { kind: "edited" | "missing" | "stale" | "conflict"; target: string; message: string }

/** What `smsai doctor` reports about host files: edited by hand, missing, or stale (R23). Writes nothing. */
export function inspectInstall(o: SyncOptions): { ok: boolean; findings: InstallFinding[] } {
  const lock = readLock(o.projectDir);
  if (!lock) return { ok: false, findings: [{ kind: "missing", target: LOCK_PATH, message: "SMSAI is not set up here (no generated.lock)" }] };
  const { cfg, desired } = desiredFromDisk(o, lock);
  const r = reconcile({ root: o.projectDir, mode: cfg.mode, hosts: cfg.hosts, desired, lock, dryRun: true });
  const findings: InstallFinding[] = [];
  for (const a of r.plan.actions) {
    if (a.op === "unchanged" || a.op === "remove") continue;
    const kind = a.why === "edited" ? "edited" : a.why === "missing" || a.why === "new" ? "missing" : "stale";
    findings.push({ kind, target: a.target, message: `${a.target} is ${kind === "edited" ? "edited by hand" : kind === "missing" ? "missing" : "out of date"}; \`smsai sync\` ${kind === "edited" ? "asks before overwriting it" : "restores it"}` });
  }
  for (const f of lock.files) {
    if (f.role !== "generated" && !existsSync(join(o.projectDir, f.path))) findings.push({ kind: "missing", target: f.path, message: `${f.path} is missing` });
  }
  for (const c of r.plan.conflicts) if (c.rule !== "edited") findings.push({ kind: "conflict", target: c.target, message: c.message });
  return { ok: findings.length === 0, findings };
}
