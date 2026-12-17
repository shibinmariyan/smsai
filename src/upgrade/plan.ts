// `smsai upgrade` (plan section 7, "Versioning and upgrades"; R10). `planUpgrade` is the view the user sees before the host's
// dialog, computed without a model and without writing anything: the version change, each file that will be migrated, the
// regenerated host files as a diff, every pack policy change on the host marked tightening or loosening, the user items
// that will stop loading, and what happens to the run in progress. `applyUpgrade` runs only for the hash of that view.
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { loadSmsaiConfig, writeSmsaiConfig } from "../config/index.ts";
import { appendEvent } from "../core/audit-log.ts";
import { readJson } from "../core/json-file.ts";
import { withLock } from "../core/lock.ts";
import { parseDocument } from "../docs/frontmatter.ts";
import { readLock } from "../setup/lock.ts";
import { syncProject, type HostAdapter } from "../setup/index.ts";
import type { Action } from "../setup/types.ts";
import { activeRunTask, loadTasks } from "../run/tasks.ts";
import { changeKind, rangeFor, satisfies, type ChangeKind } from "./semver.ts";
import { inspectSchema, migrateFile, pathOf, REGISTRY, type Registry } from "./schemas.ts";

export interface Effect { target: string; op: Action["op"]; direction: "tightening" | "loosening" | "other"; summary: string }
export interface IncompatibleItem { kind: "skill" | "rule"; name: string; file: string; requires: string }

export interface UpgradeView {
  recorded: string;
  installed: string;
  kind: ChangeKind;
  /** The range `smsai.json` will carry afterwards ("raised only by an upgrade, never by a sync"). */
  requires: { from: string; to: string };
  files: Array<{ file: string; from: number; to: number }>;
  /** Host files and settings entries `sync` would change, with the short diff. */
  host: Array<{ op: string; kind: string; target: string; diff?: string }>;
  policy: Effect[];
  incompatible: IncompatibleItem[];
  run: { id: string; effect: "continues" | "stops"; started: string | null } | null;
  /** Reasons the upgrade cannot be applied at all. */
  stops: string[];
  /** The note the plan says a major release ships with; none exists in this build. */
  notes: string[];
  hash: string;
}

export interface PlanOptions { projectDir: string; installed: string; adapters: HostAdapter[]; registry?: Registry }

/** A settings entry change is a loosening or a tightening by the list it is in: permissions.allow adds rights, deny and ask take them. */
export function classifyEntry(a: Pick<Action, "op" | "target">): Effect["direction"] {
  const m = /\bpermissions\.(allow|deny|ask)\b/.exec(a.target);
  if (!m) return "other";
  const adds = a.op === "create" || a.op === "update";
  const removes = a.op === "remove";
  if (!adds && !removes) return "other";
  return (m[1] === "allow") === adds ? "loosening" : "tightening";
}

function incompatibleItems(projectDir: string, installed: string): IncompatibleItem[] {
  const out: IncompatibleItem[] = [];
  const check = (kind: IncompatibleItem["kind"], name: string, file: string): void => {
    try {
      const meta = parseDocument(readFileSync(join(projectDir, file), "utf8"), file).meta;
      const r = meta["requires_smsai"];
      if (typeof r === "string" && !satisfies(installed, r)) out.push({ kind, name, file, requires: r });
    } catch { /* not a front-matter file; the skill and rule checks report it */ }
  };
  const skills = join(projectDir, ".smsai", "skills", "project");
  if (existsSync(skills)) {
    for (const d of readdirSync(skills).sort()) {
      const f = join(".smsai", "skills", "project", d, "SKILL.md");
      if (existsSync(join(projectDir, f))) check("skill", d, f);
    }
  }
  const rules = join(projectDir, ".smsai", "rules");
  if (existsSync(rules)) for (const f of readdirSync(rules).sort()) if (f.endsWith(".md")) check("rule", f.replace(/\.md$/, ""), join(".smsai", "rules", f));
  return out;
}

export function planUpgrade(o: PlanOptions): UpgradeView {
  const reg = o.registry ?? REGISTRY;
  const smsaiDir = join(o.projectDir, ".smsai");
  const cfg = loadSmsaiConfig(join(smsaiDir, "smsai.json"));
  const kind = changeKind(cfg.smsai_version, o.installed) ?? "same";
  const stops: string[] = [];
  if (kind === "downgrade") stops.push(`this project was last written by SMSAI ${cfg.smsai_version}; ${o.installed} is older. Install ${cfg.smsai_version} or later; an upgrade never downgrades`);

  const files: UpgradeView["files"] = [];
  for (const t of reg.types.filter((x) => x.scope === "project")) {
    const st = inspectSchema(t, pathOf(t, smsaiDir));
    if (st.status === "older") files.push({ file: `.smsai/${t.file}`, from: st.schema, to: t.current });
    else if (st.status === "newer") stops.push(`.smsai/${t.file} has schema ${st.schema}, newer than the ${t.current} this SMSAI reads; install SMSAI ${cfg.smsai_version} or later`);
    else if (st.status === "unsupported") stops.push(`.smsai/${t.file} has schema ${st.schema}, older than any this SMSAI can migrate`);
    else if (st.status === "unreadable") stops.push(st.message);
  }

  let host: UpgradeView["host"] = [];
  let policy: Effect[] = [];
  if (readLock(o.projectDir)) {
    const sync = syncProject({ projectDir: o.projectDir, adapters: o.adapters, dryRun: true });
    for (const c of sync.plan.conflicts) if (c.severity === "stop") stops.push(`${c.target}: ${c.message}`);
    const changed = sync.plan.actions.filter((a) => a.op !== "unchanged");
    host = changed.map((a) => ({ op: a.op, kind: a.kind, target: a.target, ...(a.diff ? { diff: a.diff } : {}) }));
    policy = changed.filter((a) => a.kind === "entry").map((a) => ({ target: a.target, op: a.op, direction: classifyEntry(a), summary: `${a.op} ${a.target}` }));
  }

  let run: UpgradeView["run"] = null;
  const active = existsSync(join(smsaiDir, "tasks.json")) ? activeRunTask(loadTasks(smsaiDir)) : undefined;
  if (active?.run) {
    const ledger = join(smsaiDir, "runs", active.run, "attempts.json");
    let started: string | null = null;
    if (existsSync(ledger)) {
      const l = readJson(ledger) as { started_with?: { smsai_version?: string }; migrated_to?: { smsai_version?: string } };
      started = l.migrated_to?.smsai_version ?? l.started_with?.smsai_version ?? null;
    }
    run = { id: active.run, started, effect: started && changeKind(started, o.installed) === "major" ? "stops" : "continues" };
  }

  const view: Omit<UpgradeView, "hash"> = {
    recorded: cfg.smsai_version, installed: o.installed, kind,
    requires: { from: cfg.requires, to: kind === "same" || kind === "downgrade" ? cfg.requires : rangeFor(o.installed) },
    files, host, policy, incompatible: incompatibleItems(o.projectDir, o.installed), run, stops, notes: [],
  };
  return { ...view, hash: createHash("sha256").update(JSON.stringify(view)).digest("hex") };
}

export function renderView(v: UpgradeView): string[] {
  const l: string[] = [`upgrade: SMSAI ${v.recorded} to ${v.installed} (${v.kind})`, `  requires: ${v.requires.from} -> ${v.requires.to}`];
  if (v.kind === "major") l.push("  major release: it cannot be migrated automatically; a run in progress stops and the release notes say what you must decide");
  l.push(v.files.length ? "  files to migrate (a copy of each goes to .smsai/backup/" + v.recorded + "/):" : "  files to migrate: none (every file is on the current schema)");
  for (const f of v.files) l.push(`    ${f.file}: schema ${f.from} -> ${f.to}`);
  l.push(v.host.length ? "  host files and settings that will be regenerated:" : "  host files: unchanged");
  for (const h of v.host) {
    l.push(`    ${h.op} ${h.target} (${h.kind})`);
    if (h.diff) for (const d of h.diff.split("\n")) l.push(`        ${d}`);
  }
  l.push(v.policy.length ? "  pack policy changes on the host (each marked):" : "  pack policy changes: none");
  for (const p of v.policy) l.push(`    ${p.direction.toUpperCase()}: ${p.summary}${p.direction === "loosening" ? " (needs your approval like any loosening)" : ""}`);
  for (const i of v.incompatible) l.push(`  NOT LOADED after the upgrade: ${i.kind} ${i.name} (${i.file}) requires SMSAI ${i.requires}`);
  if (v.run) l.push(v.run.effect === "stops" ? `  run ${v.run.id} (started on ${v.run.started}) STOPS: finish it on that version or abort it` : `  run ${v.run.id} continues; its state is migrated at the next runner call`);
  for (const s of v.stops) l.push(`  REFUSED: ${s}`);
  l.push(`  view hash: ${v.hash}`);
  return l;
}

function backup(projectDir: string, version: string, rels: readonly string[]): string[] {
  const done: string[] = [];
  for (const rel of rels) {
    const src = join(projectDir, rel);
    if (!existsSync(src) || !statSync(src).isFile()) continue;
    const dst = join(projectDir, ".smsai", "backup", version, rel.replace(/^\.smsai\//, ""));
    mkdirSync(dirname(dst), { recursive: true });
    copyFileSync(src, dst);
    done.push(rel);
  }
  return done;
}

export type ApplyResult = { ok: true; view: UpgradeView; backedUp: string[] } | { ok: false; message: string; view: UpgradeView };

/** Apply the upgrade the user saw: the hash must be the current view's. Nothing is written when any step is refused up front. */
export function applyUpgrade(o: PlanOptions & { hash: string; now?: Date }): ApplyResult {
  const reg = o.registry ?? REGISTRY;
  const view = planUpgrade(o);
  if (view.stops.length > 0) return { ok: false, message: `refused: ${view.stops[0]}`, view };
  if (view.hash !== o.hash) return { ok: false, message: "the view changed since it was shown, or the hash is not this view's; show it again and approve that one", view };
  if (view.kind === "same") return { ok: false, message: `nothing to upgrade: the project already records SMSAI ${view.installed}`, view };
  const smsaiDir = join(o.projectDir, ".smsai");
  return withLock(smsaiDir, { command: "smsai upgrade" }, (lock) => {
    const backedUp = backup(o.projectDir, view.recorded, [".smsai/smsai.json", ".smsai/generated.lock", ...view.files.map((f) => f.file)]);
    for (const t of reg.types.filter((x) => x.scope === "project")) migrateFile(reg, t, pathOf(t, smsaiDir));
    const cfgFile = join(smsaiDir, "smsai.json");
    const cfg = loadSmsaiConfig(cfgFile);
    writeSmsaiConfig(cfgFile, { ...cfg, smsai_version: o.installed, requires: view.requires.to });
    if (readLock(o.projectDir)) syncProject({ projectDir: o.projectDir, adapters: o.adapters });
    appendEvent(smsaiDir, lock, { event: "upgrade", detail: { from: view.recorded, to: o.installed, migrated: view.files.length, host: view.host.length } }, o.now ?? new Date());
    return { ok: true as const, view, backedUp };
  });
}
