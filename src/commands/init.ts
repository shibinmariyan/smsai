// `smsai init`, `init --scan` and `init --confirm` (plan section 7, "smsai init"; section 8 item 17).
// `--confirm` is a decision command: it carries the hash of the facts it confirms, so the host dialog shows what is decided.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { appendEvent } from "../core/audit-log.ts";
import { parseJson, writeJsonAtomic } from "../core/json-file.ts";
import { runInitScan, FACTS_PATH } from "../init/facts.ts";
import { invalidSourceFolders, sourceFolderPatterns } from "../init/source-folders.ts";
import { loadTasks, taskEventCommand, withRunner } from "../run/index.ts";
import { refreshInit, rebuildInit, RefreshError, type RefreshReport } from "../init/refresh.ts";
import { doctor, sync } from "./setup.ts";
import { CONFIRMED_PATH, cliMessage, factsConfirmed, type Outcome, factsHash, FULL_HASH, parse, print, projectDirOf, refusal, requireArg, runnerContext, UsageError, userName, type Handler } from "./common.ts";

export const init: Handler = (args, io) => {
  // Bare `smsai init` at a terminal: scan, show the facts, ask the person to confirm them, then sync and doctor. Only with
  // no arguments at all, so the host rules can match it exactly (it is on every host's user-decision list), and only
  // with a real terminal (io.ask). Without one it behaves like `init --scan` and names the confirm command.
  if (args.length === 0 && io.ask) return interactiveInit(io);
  const { values } = parse(args, { scan: { type: "boolean" }, confirm: { type: "boolean" }, hash: { type: "string" }, refresh: { type: "boolean" }, rebuild: { type: "boolean" } });
  const project = projectDirOf(values);
  if (values.refresh && values.rebuild) throw new UsageError("--refresh and --rebuild cannot be combined");
  if (values.refresh || values.rebuild) return refresh(project, values.rebuild ? "rebuild" : "refresh", values.json, io);
  if (values.confirm) return confirm(project, values.hash, values.json, io);
  // A plain scan rewrites facts.json from scratch, dropping what the confirmation settled (source folders, statuses), so
  // on confirmed facts it would void the user's decision without a word (OpenCode smoke 2026-12-22: the Lead rescanned
  // a confirmed project and every later command said "not initialised"). Changes come through --refresh, which keeps the
  // confirmation unless the facts change, or --rebuild, which says what it discards.
  if (factsConfirmed(project)) {
    return print(io, values.json, refusal("init.already-confirmed", "The project facts are already confirmed; a new scan would discard them. To pick up changes run `smsai init --refresh` (the confirmation stays unless the facts change); to start over, `smsai init --rebuild`."));
  }

  const r = runInitScan(project);
  const h = factsHash(project);
  if (values.json) {
    io.out(JSON.stringify({ ok: true, facts: FACTS_PATH, sha256: h, commands: r.facts.commands.map((c) => c.value), branch_pattern: r.facts.git.branchPattern?.value ?? null, stacks: r.facts.stacks.map((s) => s.value.label) }, null, 2));
    return 0;
  }
  io.out(`scan done: draft facts in ${FACTS_PATH} (sha256 ${h}); code map in .smsai/map/`);
  for (const s of r.facts.stacks) io.out(`  stack: ${s.value.label} (from ${s.source})${s.value.message ? `; ${s.value.message}` : ""}`);
  for (const c of r.facts.commands) io.out(`  ${c.value.kind} command: ${c.value.command} (from ${c.source})`);
  if (r.facts.git.baseBranch) io.out(`  base branch: ${r.facts.git.baseBranch.value} (${r.facts.git.baseBranch.status})`);
  io.out(r.facts.git.branchPattern ? `  branch pattern: ${r.facts.git.branchPattern.value} (${r.facts.git.branchPattern.note ?? "from existing branches"})` : "  branch pattern: none evident from existing branches; state it at confirm");
  for (const f of r.facts.sourceFolders) io.out(`  developer write folder: ${f.value} (from ${f.source}; ${f.note})`);
  if (r.facts.sourceFolders.length === 0) io.out("  developer write folders: none found; developers get no write rule until sourceFolders in facts.json lists some");
  if (r.facts.rootSource) io.out(`  ${r.facts.rootSource.value}: ${r.facts.rootSource.note}`);
  for (const n of r.facts.notRead) io.out(`  present, not read: ${n.value} (${n.source})`);
  io.out(`next: the user confirms with \`smsai init --confirm --hash ${h}\``);
  return 0;
};

function confirm(project: string, hash: string | undefined, json: boolean | undefined, io: Parameters<Handler>[1]): number {
  const h = factsHash(project);
  if (!h) return print(io, json, refusal("init.no-facts", `${FACTS_PATH} not found: run \`smsai init --scan\` first`, [{ code: "no-facts", at: FACTS_PATH, message: "missing" }]));
  const given = requireArg(hash, "--hash <sha256 of facts.json>");
  if (!FULL_HASH.test(given)) throw new UsageError("--hash must be a full SHA-256 in hex");
  if (given !== h) return print(io, json, refusal("init.hash-mismatch", `The hash is not the current ${FACTS_PATH} (${h}); scan again or confirm the current facts.`));
  let facts: unknown;
  try {
    facts = parseJson(readFileSync(join(project, FACTS_PATH), "utf8"), FACTS_PATH);
  } catch (e) {
    return print(io, json, refusal("init.facts-unreadable", `${FACTS_PATH} cannot be read: ${(e as Error).message}`));
  }
  const bad = invalidSourceFolders(facts);
  if (bad.length > 0) {
    return print(io, json, refusal("init.source-folder-refused", `sourceFolders in ${FACTS_PATH} has a pattern developers may not write: ${bad.map((b) => `"${b.pattern}" (${b.reason})`).join("; ")}`,
      bad.map((b) => ({ code: "source-folder", at: b.pattern, message: b.reason }))));
  }
  const folders = sourceFolderPatterns(facts);
  const ctx = runnerContext(io, project, "smsai init --confirm");
  const r = withRunner(ctx, (rt) => {
    writeJsonAtomic(join(project, CONFIRMED_PATH), { schema: 1, facts_sha256: h, source_folders: folders, by: userName(io), at: rt.now.toISOString() });
    appendEvent(rt.smsaiDir, rt.lock, { event: "init.confirm", detail: { facts: h.slice(0, 16), source_folders: folders.length } }, rt.now);
    return { ok: true as const, message: cliMessage("init.confirmed", "Facts confirmed.") };
  });
  if (!r.ok) return print(io, json, r);
  // Tasks that waited for init move on (one per call; the runner queues the rest behind an active run).
  const moved: string[] = [];
  for (const t of loadTasks(join(project, ".smsai")).tasks.filter((x) => x.status === "waiting for init")) {
    const e = taskEventCommand(ctx, t.id, "init-confirmed");
    if (e.ok) moved.push(t.id);
  }
  const done: Outcome & { moved: string[] } = { ...r, moved };
  const lines = [folders.length ? `developer write folders confirmed: ${folders.join(", ")}; run \`smsai sync\` to add the rules` : "no developer write folders confirmed: developers get no write rule"];
  if (moved.length) lines.push(`tasks continuing: ${moved.join(", ")}`);
  return print(io, json, done, lines);
}

/** `--refresh` and `--rebuild`: rescan under `.smsai/` only; never touches `facts-confirmed.json`, so confirmation is voided only by changed facts bytes. */
function refresh(project: string, mode: "refresh" | "rebuild", json: boolean | undefined, io: Parameters<Handler>[1]): number {
  const wasConfirmed = factsConfirmed(project);
  let r: ReturnType<typeof refreshInit>;
  try {
    r = (mode === "rebuild" ? rebuildInit : refreshInit)(project);
  } catch (e) {
    if (e instanceof RefreshError) return print(io, json, refusal(e.code, e.message));
    throw e;
  }
  const h = factsHash(project)!;
  const confirmed = factsConfirmed(project);
  const confirmation = confirmed ? "intact" : wasConfirmed ? "re-confirmation-required" : "not-confirmed";
  const rep = r.report;
  if (json) {
    io.out(JSON.stringify({ ok: true, mode, facts: FACTS_PATH, sha256: h, facts_changed: rep.factsChanged, confirmation, scope: rep.scope, changes: rep.changes, map: rep.map }, null, 2));
    return 0;
  }
  io.out(headline(mode, rep, h));
  for (const c of rep.changes.slice(0, 40)) io.out(`  ${c.change === "added" ? "+" : c.change === "removed" ? "-" : "~"} ${c.list}: ${c.label} (from ${c.source})`);
  if (rep.changes.length > 40) io.out(`  ... ${rep.changes.length - 40} more`);
  if (rep.scope === "all") io.out("  a manifest or workspace file changed: the facts of every package were refreshed");
  else if (Array.isArray(rep.scope)) io.out(`  a manifest changed: facts under ${rep.scope.join(", ")} were refreshed (packages depending on them included)`);
  io.out(`  code map: ${rep.map.parsed.length} file(s) parsed, ${rep.map.reused} reused from cache${rep.map.removed.length ? `, ${rep.map.removed.length} removed` : ""}; ${rep.map.changed ? "map rewritten" : "map unchanged"}`);
  if (mode === "rebuild") io.out("  rebuild discards: the parse cache, hand edits to facts.json (for example sourceFolders) and every fact no longer found by the scan; nothing outside .smsai/ is touched");
  if (confirmation === "intact") io.out("  confirmation intact: the facts bytes are the ones the user confirmed");
  else if (confirmation === "re-confirmation-required") io.out(`  re-confirmation required: run \`smsai init --confirm --hash ${h}\`; until then the facts count as not confirmed`);
  else io.out(`  facts are not confirmed: run \`smsai init --confirm --hash ${h}\``);
  return 0;
}

function headline(mode: "refresh" | "rebuild", rep: RefreshReport, h: string): string {
  const n = rep.changes.length;
  if (!rep.factsChanged) return `${mode} done: facts unchanged (sha256 ${h})`;
  return `${mode} done: facts changed, ${n} fact change(s) (sha256 ${h})`;
}

function interactiveInit(io: Parameters<Handler>[1]): number | Promise<number> {
  const project = projectDirOf({});
  if (factsConfirmed(project)) {
    io.out("The project facts are already confirmed. To pick up changes run `smsai init --refresh`; to start over, `smsai init --rebuild`.");
    return 0;
  }
  const scanned = init(["--scan"], { ...io, ask: undefined });
  if (scanned !== 0) return scanned;
  const h = factsHash(project);
  if (!h) return 1;
  io.out("");
  io.out("These facts decide which commands count as your checks (tests, lint) and which folders developer agents may write.");
  const answer = (io.ask?.("Are they right? Confirm them [y/N]: ") ?? "").trim().toLowerCase();
  if (answer !== "y" && answer !== "yes") {
    io.out(`Not confirmed. Edit ${FACTS_PATH} if something is wrong and run \`smsai init\` again, or confirm these later with \`smsai init --confirm --hash ${h}\`.`);
    return 0;
  }
  // The hash of exactly what was shown: the file is read again by confirm, which refuses if it changed in between.
  const c = confirm(project, h, false, io);
  if (c !== 0) return c;
  io.out("");
  return Promise.resolve(sync([], io)).then((r) => {
    if (r !== 0) return r;
    io.out("");
    return Promise.resolve(doctor([], io)).then((d) => {
      if (d === 0) io.out("\nReady. Open your coding agent in this project and ask for a change.");
      return d;
    });
  });
}
