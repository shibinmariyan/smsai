// `smsai dependency check [--run <id>] -- <install command>` (plan section 8 item 19, R60): before any package install, the
// runner checks that each requested package is named in an approved design (TDD or LLD) of the current task, exists (and the
// exact version, when one is given) by the package manager's read-only lookup, and is not a look-alike of a popular package or
// of one the project already has. Exit 0: nothing refused (look-alike flags are printed for the user and the Security
// Reviewer, never a refusal). Exit 1: refused, with one line per refusal. The install itself still goes through the host's
// dialog (the ask list); this command runs nothing but the lookups.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { checkDependencies, formatDependencyReport, spawnLookup, type LookupRunner } from "../gates/dependency.ts";
import { gateDocument, loadDocuments } from "../documents/index.ts";
import { loadLedger } from "../run/attempts.ts";
import { loadTasks } from "../run/index.ts";
import { UsageError, docsDirOf, parse, projectDirOf, type Handler, type Io } from "./common.ts";

const USAGE = "usage: smsai dependency check [--run <id>] -- <install command>";

/** Tests replace the lookup so no network is used; the CLI never sets this. */
let lookup: LookupRunner = spawnLookup;
export const setDependencyLookup = (l: LookupRunner): void => { lookup = l; };

/**
 * The bodies of the approved TDD and LLD of the current task: the documents the run produced or took as inputs, of type tdd or
 * lld, that pass the document gate (approved, hash matching, not stale). None without an active run, so every new name is then
 * "not in the approved design". Read-only.
 */
export function approvedDesignTexts(project: string, run: string | undefined): string[] {
  const smsai = join(project, ".smsai");
  const id = run ?? loadTasks(smsai).tasks.find((t) => t.run !== undefined && ["running", "waiting for user", "waiting for acceptance"].includes(t.status))?.run;
  if (!id) return [];
  const ledgerFile = join(smsai, "runs", id, "ledger.json");
  if (!existsSync(ledgerFile)) return [];
  const ledger = loadLedger(join(smsai, "runs", id));
  const refs = new Set<string>(ledger.produced.map((d) => d.path));
  for (const a of ledger.attempts) for (const p of a.inputs) if (!p.ref.includes(":")) refs.add(p.ref);
  const { docs } = loadDocuments(docsDirOf(project));
  const mine = docs.filter((d) => (d.type === "TDD" || d.type === "LLD") && [...refs].some((r) => join(project, r) === d.path));
  return mine.filter((d) => gateDocument(docs, d.id).ok).map((d) => d.body);
}

export const dependency: Handler = (args: string[], io: Io) => {
  const [sub, ...rest] = args;
  if (sub !== "check") throw new UsageError(USAGE);
  const dd = rest.indexOf("--");
  const own = dd >= 0 ? rest.slice(0, dd) : rest;
  const command = dd >= 0 ? rest.slice(dd + 1) : [];
  if (command.length === 0) throw new UsageError(USAGE);
  const { values } = parse(own, { run: { type: "string" } });
  const project = projectDirOf(values);
  const report = checkDependencies({ argv: command, projectDir: project, designTexts: approvedDesignTexts(project, values.run), run: lookup });
  const lines = formatDependencyReport(report);
  if (values.json) io.out(JSON.stringify({ ok: report.ok, entries: report.entries, problems: report.problems }, null, 2));
  else {
    io.out(report.command === null ? "not a package install; nothing to check" : report.ok ? `dependency check passed for ${report.entries.map((e) => e.name).join(", ") || "(no named packages)"}` : "dependency check refused this install");
    for (const l of lines) io.out(`  ${l}`);
    for (const p of report.problems) io.out(`  warning: ${p}`);
    if (report.entries.some((e) => e.flags.length > 0)) io.out("  Show the flagged names to the user and the Security Reviewer before the install is approved.");
    if (!report.ok) io.out("  Nothing was installed. A package the design does not name needs the design changed and approved first.");
  }
  return report.ok ? 0 : 1;
};
