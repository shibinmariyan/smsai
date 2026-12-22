// What the runner does about versions at every call (plan section 7, "Versioning and upgrades"; R10). Pure of the runner:
// it returns a decision, and `src/run/context.ts` turns it into catalog messages.
//  - the project's `requires` range excludes the installed SMSAI: refuse, name the version to install;
//  - the installed SMSAI is a minor or major step ahead of the one that wrote the project: refuse until `smsai upgrade`;
//  - a file with a newer schema than this SMSAI reads: refuse, name the version to install;
//  - an active run that started on an older major: stop (finish it there or abort it); on a minor or patch step the run's
//    files are migrated forward at this call (`migrateRun`).
import { existsSync } from "node:fs";
import { join } from "node:path";
import { readJson, writeJsonAtomic } from "../core/json-file.ts";
import { changeKind, parseVersion, satisfies } from "./semver.ts";
import { currentSchemas, inspectSchema, migrateFile, pathOf, REGISTRY, type Registry } from "./schemas.ts";

export interface VersionSupport {
  /** The installed SMSAI version. */
  installed: string;
  /** Replaces the real registry (tests). */
  registry?: Registry;
}

/** What a run records about the SMSAI that started it and, after a migration, the one it was brought to. */
export interface RunVersions { smsai_version: string; schemas: Record<string, number> }

export type VersionDecision =
  | { ok: true; migrate: boolean }
  | { ok: false; id: "version.refused.requires"; params: { requires: string; recorded: string; installed: string } }
  | { ok: false; id: "version.refused.upgrade-needed"; params: { recorded: string; installed: string } }
  | { ok: false; id: "version.refused.schema-newer"; params: { file: string; schema: number; supported: number; need: string } }
  | { ok: false; id: "version.stopped.major-run"; params: { run: string; started: string; installed: string } };

export const startedWith = (v: VersionSupport): RunVersions => ({ smsai_version: v.installed, schemas: currentSchemas(v.registry ?? REGISTRY) });

interface RunRecords { started_with?: RunVersions; migrated_to?: RunVersions }

export function checkVersions(v: VersionSupport, projectDir: string, run: { id: string; dir: string } | null): VersionDecision {
  const reg = v.registry ?? REGISTRY;
  const smsaiDir = join(projectDir, ".smsai");
  const cfgPath = join(smsaiDir, "smsai.json");
  if (!existsSync(cfgPath)) return { ok: true, migrate: false };
  let recorded: string;
  let requires: string;
  try {
    const cfg = readJson(cfgPath) as { smsai_version?: unknown; requires?: unknown };
    if (typeof cfg.smsai_version !== "string" || typeof cfg.requires !== "string") return { ok: true, migrate: false };
    recorded = cfg.smsai_version;
    requires = cfg.requires;
  } catch {
    return { ok: true, migrate: false }; // an unreadable smsai.json is reported by doctor and the config loader
  }
  if (!satisfies(v.installed, requires)) {
    const step = changeKind(recorded, v.installed);
    if (step === "downgrade" || step === null) return { ok: false, id: "version.refused.requires", params: { requires, recorded, installed: v.installed } };
    return { ok: false, id: "version.refused.upgrade-needed", params: { recorded, installed: v.installed } };
  }
  const step = changeKind(recorded, v.installed);
  if (step === "minor" || step === "major") return { ok: false, id: "version.refused.upgrade-needed", params: { recorded, installed: v.installed } };

  for (const t of reg.types.filter((x) => x.scope === "project")) {
    const st = inspectSchema(t, pathOf(t, smsaiDir));
    if (st.status === "newer") return { ok: false, id: "version.refused.schema-newer", params: { file: `.smsai/${t.file}`, schema: st.schema, supported: t.current, need: recorded } };
  }
  if (!run) return { ok: true, migrate: false };

  let rec: RunRecords = {};
  const ledgerFile = join(run.dir, "attempts.json");
  if (existsSync(ledgerFile)) {
    try { rec = readJson(ledgerFile) as RunRecords; } catch { /* the loaders report an unreadable ledger */ }
  }
  const startVersion = rec.migrated_to?.smsai_version ?? rec.started_with?.smsai_version;
  for (const t of reg.types.filter((x) => x.scope === "run")) {
    const st = inspectSchema(t, pathOf(t, run.dir));
    if (st.status === "newer") return { ok: false, id: "version.refused.schema-newer", params: { file: `${run.id}/${t.file}`, schema: st.schema, supported: t.current, need: rec.started_with?.smsai_version ?? recorded } };
  }
  if (startVersion) {
    const kind = changeKind(startVersion, v.installed);
    if (kind === "major") return { ok: false, id: "version.stopped.major-run", params: { run: run.id, started: startVersion, installed: v.installed } };
    if (kind === "minor" || kind === "patch") return { ok: true, migrate: true };
  }
  const needs = reg.types.some((t) => t.scope === "run" && inspectSchema(t, pathOf(t, run.dir)).status === "older");
  return { ok: true, migrate: needs };
}

/** Migrate the run's files forward and record the version the run now stands on. Returns the files it changed. */
export function migrateRun(v: VersionSupport, runDir: string): string[] {
  const reg = v.registry ?? REGISTRY;
  const done: string[] = [];
  for (const t of reg.types.filter((x) => x.scope === "run")) {
    const r = migrateFile(reg, t, pathOf(t, runDir));
    if (r) done.push(`${t.file} (schema ${r.from} to ${r.to})`);
  }
  const ledgerFile = join(runDir, "attempts.json");
  if (existsSync(ledgerFile)) {
    const ledger = readJson(ledgerFile) as RunRecords & Record<string, unknown>;
    if ((ledger.migrated_to ?? ledger.started_with)?.smsai_version !== v.installed) {
      ledger.migrated_to = startedWith(v);
      writeJsonAtomic(ledgerFile, ledger);
      if (!done.some((d) => d.startsWith("attempts.json"))) done.push("attempts.json (version record)");
    }
  }
  return done;
}

/** Is this a version string the runner can compare? (A bad `smsai_version` is caught by the schema; this is for callers.) */
export const readable = (s: string): boolean => parseVersion(s) !== null;
