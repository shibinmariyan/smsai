// plan -> diff -> apply, as one function with a dry-run switch so the plan the user reviews is the code that runs.
// Rules (plan section 7): never overwrite a file SMSAI did not create; add only SMSAI's entries to a shared JSON file;
// record everything in generated.lock; uninstall removes exactly what the lock lists (R23, R53, R54).
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { writeFileAtomic } from "../core/json-file.ts";
import { blockText, findBlock, insertBlock, removeBlock } from "./blocks.ts";
import { gitDir, readText, refOf, removeFile, resolveRef, rmdirIfEmpty, sha256 } from "./fsutil.ts";
import { addEntry, createdContainers, detectFormat, hasEntry, parseObject, pruneCreated, removeEntry, serialize, type Json, type JsonFormat } from "./json-merge.ts";
import { emptyLock } from "./lock.ts";
import { machineVars, renderMachine, unrenderMachine, type MachineVars } from "./machine.ts";
import {
  GIT_REF, LOCK_PATH, SetupError,
  type Action, type BlockSpec, type Conflict, type Desired, type GeneratedLock, type LockEntry, type Mode, type Plan, type Why,
} from "./types.ts";

export interface ReconcileOptions {
  root: string;
  mode: Mode;
  hosts: string[];
  desired: Desired;
  lock: GeneratedLock | null;
  dryRun: boolean;
  /** Generated files and blocks the user agreed to overwrite although they were edited by hand. */
  overwrite?: ReadonlySet<string>;
  /** Remove everything the lock lists (and the lock). */
  uninstall?: boolean;
  isTracked?: (relPath: string) => boolean;
  /** For tests: this machine's values for machine files. */
  machineVars?: MachineVars;
}

export interface ReconcileResult { plan: Plan; lock: GeneratedLock | null }

export function gitTracked(root: string, rel: string): boolean {
  const r = spawnSync("git", ["-C", root, "ls-files", "--error-unmatch", "--", rel], { stdio: "ignore" });
  return r.status === 0;
}

export function lineDiff(before: string | null, after: string | null): string {
  const a = before === null ? [] : before.split("\n");
  const b = after === null ? [] : after.split("\n");
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let ea = a.length, eb = b.length;
  while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) { ea--; eb--; }
  const out = [...a.slice(s, ea).map((l) => `- ${l}`), ...b.slice(s, eb).map((l) => `+ ${l}`)];
  return out.length > 40 ? [...out.slice(0, 40), `... ${out.length - 40} more lines`].join("\n") : out.join("\n");
}

function missingDirs(file: string): string[] {
  const out: string[] = [];
  let d = dirname(file);
  while (!existsSync(d)) {
    out.unshift(d);
    const up = dirname(d);
    if (up === d) break;
    d = up;
  }
  return out;
}

const entryKey = (e: { file: string; path: string[]; op: string; value: unknown }): string =>
  `${e.file}\u0000${e.path.join("\u0001")}\u0000${e.op}${e.op === "add" ? `\u0000${JSON.stringify(e.value)}` : ""}`;

/** Committed mode: the machine files only, which are never committed (m4/PLAN.md C1). Null when there are none. */
export function machineExcludeBlock(desired: Desired): BlockSpec | null {
  const lines = desired.files.filter((f) => f.machine).map((f) => `/${f.path}`);
  return lines.length ? { file: `${GIT_REF}info/exclude`, id: "exclude", content: lines.join("\n"), style: "hash" } : null;
}

/** Lines for `.git/info/exclude` in local mode: the folder and every generated host file (R53). */
export function localExcludeBlock(desired: Desired): BlockSpec {
  const lines = [
    "/.smsai/",
    ...desired.files.filter((f) => f.role === "generated" && !f.path.startsWith(".smsai/")).map((f) => `/${f.path}`),
    // Settings files SMSAI merges entries into (.claude/settings.local.json in local mode): hidden too. Found by CI
    // 2026-12-23, where no global git ignore covers settings.local.json as Claude Code's own setup often does.
    ...desired.entries.filter((e) => !e.file.startsWith(".smsai/")).map((e) => `/${e.file}`),
    // A project file that holds a local-mode block (CLAUDE.local.md) is hidden too, so git sees nothing (R53).
    ...desired.blocks.filter((b) => !b.file.startsWith(GIT_REF)).map((b) => `/${b.file}`),
  ];
  return { file: `${GIT_REF}info/exclude`, id: "exclude", content: [...new Set(lines)].join("\n"), style: "hash" };
}

export function reconcile(o: ReconcileOptions): ReconcileResult {
  const { root, dryRun } = o;
  const uninstall = o.uninstall === true;
  const overwrite = o.overwrite ?? new Set<string>();
  const tracked = o.isTracked ?? ((rel: string) => gitTracked(root, rel));
  const actions: Action[] = [];
  const conflicts: Conflict[] = [];
  const old = o.lock;
  const lock: GeneratedLock = old ? structuredClone(old) : emptyLock(o.mode, o.hosts);
  lock.mode = o.mode;
  lock.hosts = o.hosts;
  // Outside a git repository there is nothing to commit, so nothing to exclude.
  const machineBlock = o.mode === "committed" && gitDir(root) ? machineExcludeBlock(o.desired) : null;
  const desired: Desired = uninstall
    ? { files: [], entries: [], blocks: [] }
    : { ...o.desired, blocks: o.mode === "local" ? [...o.desired.blocks, localExcludeBlock(o.desired)] : machineBlock ? [...o.desired.blocks, machineBlock] : o.desired.blocks };
  let vars: MachineVars | undefined;
  const mvars = (): MachineVars => (vars ??= o.machineVars ?? machineVars(root));
  const newDirs: string[] = [];
  const writes = new Map<string, string>();
  const deletes = new Set<string>();
  const act = (op: Action["op"], kind: Action["kind"], target: string, why: Why, diff?: string): void => {
    actions.push({ op, kind, target, why, ...(diff ? { diff } : {}) });
  };
  const stop = (rule: Conflict["rule"], target: string, message: string): void => { conflicts.push({ severity: "stop", rule, target, message }); };
  const note = (rule: Conflict["rule"], target: string, message: string): void => { conflicts.push({ severity: "note", rule, target, message }); };
  const refuseTracked = (ref: string, abs: string): boolean => {
    if (o.mode === "local" && !ref.startsWith(GIT_REF) && existsSync(abs) && tracked(ref)) {
      stop("tracked", ref, `${ref} is tracked by git; local mode never edits a tracked file`);
      return true;
    }
    return false;
  };
  const writeOut = (abs: string, text: string): void => {
    for (const d of missingDirs(abs)) newDirs.push(d);
    writes.set(abs, text);
  };
  const write = writeOut;

  // ---- files ----
  const lockFiles = new Map(lock.files.map((f) => [f.path, f]));
  const wanted = new Set<string>();
  for (const d of desired.files) {
    wanted.add(d.path);
    const abs = resolveRef(root, d.path);
    // A machine file is compared and hashed in its template form, and written with this machine's values.
    const disk = readText(abs);
    const cur = d.machine && disk !== null ? unrenderMachine(disk, mvars()) : disk;
    const write = (a: string, text: string): void => writeOut(a, d.machine ? renderMachine(text, mvars()) : text);
    const l = lockFiles.get(d.path);
    const setLock = (content: string): void => {
      const entry = { path: d.path, sha256: sha256(content), role: d.role, ...(d.machine ? { machine: true as const } : {}) };
      const i = lock.files.findIndex((f) => f.path === d.path);
      if (i >= 0) lock.files[i] = entry; else lock.files.push(entry);
    };
    if (refuseTracked(d.path, abs)) continue;
    if (!l) {
      if (cur !== null) { stop("taken", d.path, `${d.path} exists and SMSAI did not create it; move it or choose another name (SMSAI never overwrites a file it did not create)`); continue; }
      act("create", "file", d.path, "new", lineDiff(null, d.content));
      write(abs, d.content);
      setLock(d.content);
      continue;
    }
    if (cur === null) {
      act("create", "file", d.path, "missing", lineDiff(null, d.content));
      write(abs, d.content);
      setLock(d.content);
      continue;
    }
    // A machine file is SMSAI's alone and holds this machine's paths (a moved project looks "edited"): sync rewrites it,
    // and doctor's settings check reports any difference before that.
    const edited = !d.machine && sha256(cur) !== l.sha256;
    if (d.role === "source") { act("unchanged", "file", d.path, "stale"); continue; }
    if (d.role === "config") {
      if (cur === d.content) act("unchanged", "file", d.path, "stale");
      else { act("update", "file", d.path, "stale", lineDiff(cur, d.content)); write(abs, d.content); setLock(d.content); }
      continue;
    }
    if (edited && !overwrite.has(d.path)) {
      act("skip", "file", d.path, "edited", lineDiff(cur, d.content));
      note("edited", d.path, `${d.path} was edited by hand; it is left as it is until you agree to overwrite it`);
    } else if (cur !== d.content) {
      act("update", "file", d.path, edited ? "edited" : "stale", lineDiff(cur, d.content));
      write(abs, d.content);
      setLock(d.content);
    } else {
      if (edited) setLock(d.content);
      act("unchanged", "file", d.path, "stale");
    }
  }
  for (const l of [...lock.files]) {
    if (wanted.has(l.path) || !(uninstall || l.role === "generated")) continue;
    const abs = resolveRef(root, l.path);
    const disk = readText(abs);
    const cur = l.machine && disk !== null ? unrenderMachine(disk, mvars()) : disk;
    lock.files = lock.files.filter((f) => f.path !== l.path);
    if (cur === null) { act("remove", "file", l.path, "removed"); continue; }
    if (l.machine || sha256(cur) === l.sha256) { act("remove", "file", l.path, "removed", lineDiff(disk, null)); deletes.add(abs); }
    else { act("skip", "file", l.path, "edited"); note("edited", l.path, `${l.path} was edited since SMSAI wrote it, so it is kept (and no longer tracked)`); }
  }

  // ---- entries in shared JSON files ----
  const jsonFiles = new Set([...desired.entries.map((e) => e.file), ...lock.entries.map((e) => e.file)]);
  for (const file of jsonFiles) {
    const abs = resolveRef(root, file);
    const text = readText(abs);
    const want = desired.entries.filter((e) => e.file === file);
    if (want.length > 0 && refuseTracked(file, abs)) continue;
    let data: Json;
    try {
      data = text === null ? {} : parseObject(text, abs);
    } catch (err) {
      stop("unreadable", file, (err as Error).message);
      continue;
    }
    const rec = lock.jsonFiles.find((j) => j.file === file);
    const fmt: JsonFormat = text === null ? { indent: "  ", trailingNewline: true } : detectFormat(text);
    const created = rec ? rec.created : text === null;
    const permissions = (data as { permissions?: { allow?: unknown } }).permissions;
    const userAllow = rec ? rec.userAllow : Array.isArray(permissions?.allow)
      ? (permissions.allow as unknown[]).filter((r): r is string => typeof r === "string")
      : undefined;
    let changed = false;
    const containers: string[][] = rec ? structuredClone(rec.createdPaths) : [];
    const mine = lock.entries.filter((e) => e.file === file);
    const keep: LockEntry[] = [];
    const wantKeys = new Set(want.map(entryKey));
    for (const le of mine) {
      const stays = wantKeys.has(entryKey(le)) || (le.op === "set" && want.some((w) => w.op === "set" && isDeepStrictEqual(w.path, le.path)));
      if (stays) { keep.push(le); continue; }
      const ok = removeEntry(data, le);
      act("remove", "entry", `${file} ${le.path.join(".")} ${le.op === "add" ? JSON.stringify(le.value) : ""}`.trim(), "removed");
      if (ok) changed = true;
    }
    const kept = new Map(keep.map((e) => [entryKey(e), e]));
    const setByPath = (p: string[]): LockEntry | undefined => keep.find((e) => e.op === "set" && isDeepStrictEqual(e.path, p));
    const result: LockEntry[] = [];
    for (const w of want) {
      const label = `${file} ${w.path.join(".")} ${w.op === "add" ? JSON.stringify(w.value) : ""}`.trim();
      const le = w.op === "add" ? kept.get(entryKey(w)) : setByPath(w.path);
      if (w.op === "set" && le && !isDeepStrictEqual(le.value, w.value)) {
        if (hasEntry(data, { path: w.path, op: "set", value: le.value })) {
          removeEntry(data, le);
          const r = addEntry(data, file, w.path, "set", w.value);
          if ("added" in r) { result.push({ ...r.added, createdDepth: le.createdDepth }); act("update", "entry", label, "stale"); changed = true; }
        } else {
          note("value-conflict", label, `${file}: ${w.path.join(".")} was changed since SMSAI set it; left as it is`);
          result.push(le);
        }
        continue;
      }
      const r = addEntry(data, file, w.path, w.op, w.value);
      if ("added" in r) { result.push(r.added); containers.push(...createdContainers(r.added)); act("create", "entry", label, le ? "missing" : "new"); changed = true; }
      else if ("present" in r) { if (le) result.push(le); act("unchanged", "entry", label, "stale"); }
      else { note("value-conflict", label, `${file}: ${r.conflict}; SMSAI does not change it`); act("skip", "entry", label, "new"); }
    }
    lock.entries = [...lock.entries.filter((e) => e.file !== file), ...result];
    const hasMine = result.length > 0;
    const remaining = changed ? pruneCreated(data, containers) : containers;
    if (changed) {
      if (created && Object.keys(data).length === 0 && !hasMine) { if (text !== null) deletes.add(abs); }
      else write(abs, serialize(data, fmt));
    }
    lock.jsonFiles = lock.jsonFiles.filter((j) => j.file !== file);
    if (hasMine) lock.jsonFiles.push({ file, created, indent: fmt.indent, trailingNewline: fmt.trailingNewline, createdPaths: remaining, ...(userAllow?.length ? { userAllow } : {}) });
  }

  // ---- marked blocks ----
  const texts = new Map<string, string | null>();
  const textOf = (abs: string): string | null => (texts.has(abs) ? texts.get(abs)! : readText(abs));
  const blockFiles = new Map<string, { created: boolean }>();
  const wantedBlocks = new Set(desired.blocks.map((b) => `${b.file}\u0000${b.id}`));
  for (const b of desired.blocks) {
    const abs = resolveRef(root, b.file);
    const cur = textOf(abs);
    const l = lock.blocks.find((x) => x.file === b.file && x.id === b.id);
    if (refuseTracked(b.file, abs)) continue;
    const bt = blockText(b.id, b.style, b.content);
    const found = cur === null ? null : findBlock(cur, b.id, b.style);
    const label = `${b.file} block ${b.id}`;
    if (!found) {
      const ins = insertBlock(cur ?? "", bt);
      act("create", "block", label, l ? "missing" : "new", lineDiff(cur, ins.text));
      texts.set(abs, ins.text);
      if (cur === null) for (const d of missingDirs(abs)) newDirs.push(d);
      lock.blocks = lock.blocks.filter((x) => x !== l);
      lock.blocks.push({ file: b.file, id: b.id, style: b.style, sha256: sha256(bt), fileCreated: cur === null, leadingNewline: ins.leadingNewline });
      blockFiles.set(abs, { created: cur === null });
      continue;
    }
    if (!l) { stop("taken", label, `${b.file} already has a block "${b.id}" that SMSAI did not add`); continue; }
    const edited = sha256(found.text) !== l.sha256;
    if (edited && !overwrite.has(label)) {
      act("skip", "block", label, "edited", lineDiff(found.text, bt));
      note("edited", label, `${label} was edited by hand; it is left as it is until you agree to overwrite it`);
    } else if (found.text !== bt) {
      act("update", "block", label, edited ? "edited" : "stale", lineDiff(found.text, bt));
      texts.set(abs, cur!.slice(0, found.start) + bt + cur!.slice(found.end));
      l.sha256 = sha256(bt);
    } else act("unchanged", "block", label, "stale");
  }
  for (const l of [...lock.blocks]) {
    if (wantedBlocks.has(`${l.file}\u0000${l.id}`)) continue;
    const abs = resolveRef(root, l.file);
    const cur = textOf(abs);
    const label = `${l.file} block ${l.id}`;
    lock.blocks = lock.blocks.filter((x) => x !== l);
    const found = cur === null ? null : findBlock(cur, l.id, l.style);
    if (!found) { act("remove", "block", label, "removed"); continue; }
    if (sha256(found.text) !== l.sha256) { act("skip", "block", label, "edited"); note("edited", label, `${label} was edited since SMSAI wrote it, so it is kept`); continue; }
    act("remove", "block", label, "removed", lineDiff(found.text, null));
    const next = removeBlock(cur!, l.id, l.style, l.leadingNewline);
    texts.set(abs, next);
    if (l.fileCreated && next === "") blockFiles.set(abs, { created: true });
  }
  for (const [abs, text] of texts) {
    if (text === "") {
      if (blockFiles.get(abs)?.created) deletes.add(abs);
      else write(abs, "");
    } else if (text !== null) write(abs, text);
  }

  const result: ReconcileResult = { plan: { actions, conflicts }, lock };
  if (dryRun || conflicts.some((c) => c.severity === "stop")) return result;

  // ---- apply ----
  for (const [abs, text] of writes) if (!deletes.has(abs)) writeFileAtomic(abs, text);
  for (const abs of deletes) removeFile(abs);
  for (const d of newDirs) {
    const ref = refOf(root, d);
    if (!lock.dirs.includes(ref)) lock.dirs.push(ref);
  }
  if (uninstall) {
    removeFile(join(root, LOCK_PATH));
  }
  const dirs = [...lock.dirs].sort((a, b) => b.split("/").length - a.split("/").length);
  for (const ref of dirs) {
    const abs = resolveRef(root, ref);
    if (!existsSync(abs)) { lock.dirs = lock.dirs.filter((x) => x !== ref); continue; }
    if (uninstall || deletes.size > 0) { rmdirIfEmpty(abs); if (!existsSync(abs)) lock.dirs = lock.dirs.filter((x) => x !== ref); }
  }
  return { plan: result.plan, lock: uninstall ? null : lock };
}

export { SetupError };
