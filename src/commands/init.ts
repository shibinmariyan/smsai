// `smsai init`, `init --scan` and `init --confirm` (plan section 7, "smsai init"; section 8 item 17).
// `--confirm` is a decision command: it carries the hash of the facts it confirms, so the host dialog shows what is decided.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { appendEvent } from "../core/audit-log.ts";
import { parseJson, writeJsonAtomic } from "../core/json-file.ts";
import { runInitScan, FACTS_PATH } from "../init/facts.ts";
import { invalidSourceFolders, sourceFolderPatterns } from "../init/source-folders.ts";
import { loadTasks, taskEventCommand, withRunner } from "../run/index.ts";
import { CONFIRMED_PATH, cliMessage, type Outcome, factsHash, FULL_HASH, parse, print, projectDirOf, refusal, requireArg, runnerContext, UsageError, userName, type Handler } from "./common.ts";

export const init: Handler = (args, io) => {
  const { values } = parse(args, { scan: { type: "boolean" }, confirm: { type: "boolean" }, hash: { type: "string" }, refresh: { type: "boolean" }, rebuild: { type: "boolean" } });
  const project = projectDirOf(values);
  if (values.refresh || values.rebuild) {
    io.err("init: --refresh and --rebuild are not built yet");
    return 2;
  }
  if (values.confirm) return confirm(project, values.hash, values.json, io);

  const r = runInitScan(project);
  const h = factsHash(project);
  if (values.json) {
    io.out(JSON.stringify({ ok: true, facts: FACTS_PATH, sha256: h, commands: r.facts.commands.map((c) => c.value), stacks: r.facts.stacks.map((s) => s.value.label) }, null, 2));
    return 0;
  }
  io.out(`scan done: draft facts in ${FACTS_PATH} (sha256 ${h}); code map in .smsai/map/`);
  for (const s of r.facts.stacks) io.out(`  stack: ${s.value.label} (from ${s.source})${s.value.message ? `; ${s.value.message}` : ""}`);
  for (const c of r.facts.commands) io.out(`  ${c.value.kind} command: ${c.value.command} (from ${c.source})`);
  if (r.facts.git.baseBranch) io.out(`  base branch: ${r.facts.git.baseBranch.value} (${r.facts.git.baseBranch.status})`);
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
