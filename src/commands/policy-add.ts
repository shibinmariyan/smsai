// `smsai policy add|remove|requests|explain` (plan section 8, items 11 and 12; R52). `policy check` stays in policy.ts.
//   add <path> --hash <h>      decision (ask list): merge a policy file into the project layer, entry by entry
//   remove <id>                decision (ask list): an allow added from the chat is removed at once; removing a deny records a
//                              removal request (the deny stays, and is ignored only for a user who approves the request)
//   requests                   read-only: allow entries and whether this user approved them
//   explain <kind> <value>     read-only: which layer and rule decide one call (kinds: command, write, read, domain)
// Tightening entries (every deny) apply at once. Loosening entries (every allow) are written to the project file as requests
// and apply for a user only after that user's `smsai approve request <id> --hash <entry hash>`.
import { lstatSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { withLock } from "../core/lock.ts";
import { parseJson, writeJsonAtomic } from "../core/json-file.ts";
import { checkPolicy } from "../policy/check.ts";
import { scanLines } from "../gates/secret-scan.ts";
import { buildPolicy, decide, flatten, loosensSection, entryName, removalHash, requestId, strengthOf, type FlatEntry, type ListName, type PolicyFile } from "../policy/layers.ts";
import { UsageError, cliMessage, loadOrgPolicy, loadPackPolicy, packageVersion, parse, print, projectDirOf, refusal, sha256, userName, type Handler, type Io, type Outcome } from "./common.ts";
import { loadLayers, logEvent, policyPath, readGovernance, readProjectPolicy, requestApproved, writeGovernance, type PolicyRecord, type RemovalRecord } from "./governance.ts";
import { existsSync } from "node:fs";
import { join } from "node:path";

const USAGE = "usage: smsai policy add <path> --hash <h> | remove <id> | requests | explain <command|write|read|domain> <value>";
const MAX_POLICY_BYTES = 256 * 1024;
const prob = (message: string) => ({ code: "info", message });
const KINDS: Record<string, ListName> = { command: "commands", write: "write_paths", read: "read_paths", domain: "domains" };

export type Refusal = { file: string; problems: string[] };

/** Read and validate a policy file: size, JSON, `checkPolicy` (schema, reasons, R14 for allows), seeded secrets. */
export function inspectPolicyFile(path: string): { bytes: Buffer; policy: PolicyFile; sha256: string } | Refusal {
  const abs = resolve(path);
  let st;
  try {
    st = lstatSync(abs);
  } catch {
    return { file: path, problems: [`${path}: not found`] };
  }
  if (st.isSymbolicLink() || !st.isFile()) return { file: path, problems: [`${path}: only a regular file is accepted`] };
  if (st.size > MAX_POLICY_BYTES) return { file: path, problems: [`${path}: over the ${MAX_POLICY_BYTES}-byte limit`] };
  const bytes = readFileSync(abs);
  let parsed: unknown;
  try {
    parsed = parseJson(bytes.toString("utf8"), path);
  } catch (e) {
    return { file: path, problems: [(e as Error).message] };
  }
  const problems = checkPolicy(parsed).map((f) => `${f.at}: ${f.message} [${f.rule}]`);
  const lines = bytes.toString("utf8").split("\n").map((text, i) => ({ line: i + 1, text }));
  for (const f of scanLines(path, lines)) problems.push(`secret scan: line ${f.line}: ${f.message} [${f.kind}]`);
  if (problems.length > 0) return { file: path, problems };
  return { bytes, policy: parsed as PolicyFile, sha256: sha256(bytes) };
}

/** What the dialog is deciding: every entry, its strength, its reason and whether it tightens or loosens. */
export function policyView(entries: readonly FlatEntry[], fileHash: string): string[] {
  const lines = entries.map((e) => `  ${e.id} ${entryName(e)}: ${e.value} [${strengthOf(e.section)}, ${e.loosens ? "loosens: a request, applies for you only after `smsai approve request`" : "tightens: applies on approval"}] reason: ${e.reason}`);
  return [`policy entries: ${entries.length}`, ...lines, `hash: ${fileHash}`];
}


export const policyChat: Handler = (args: string[], io: Io) => {
  const [sub, ...rest] = args;
  switch (sub) {
    case "add": {
      const { values, positionals } = parse(rest, { hash: { type: "string" } });
      if (positionals.length !== 1) throw new UsageError(USAGE);
      const project = projectDirOf(values);
      if (!existsSync(join(project, ".smsai"))) return print(io, values.json, refusal("policy.not-set-up", "There is no .smsai/ folder. Run `smsai setup` first."));
      const insp = inspectPolicyFile(positionals[0]!);
      if ("problems" in insp) return print(io, values.json, refusal("policy.refused", "The policy cannot be added.", insp.problems.map(prob)));
      const incoming = flatten(insp.policy);
      const view = policyView(incoming, insp.sha256);
      if (!values.hash) return print(io, values.json, refusal("policy.hash-missing", "Pass the hash of the policy you approved with --hash.", view.map(prob)));
      if (values.hash !== insp.sha256) return print(io, values.json, refusal("policy.hash-mismatch", "The policy differs from the one that was approved.", [prob(`hash of this policy: ${insp.sha256}`)]));
      const now = new Date();
      const result = withLock(join(project, ".smsai"), { command: "smsai policy add" }, (lock) => {
        const current = flatten(readProjectPolicy(project));
        const have = new Set(current.map((e) => `${e.section}.${e.list}\0${e.value}`));
        const fresh = incoming.filter((e) => !have.has(`${e.section}.${e.list}\0${e.value}`));
        writeJsonAtomic(policyPath(project), buildPolicy([...current, ...fresh]));
        const gov = readGovernance(project);
        const recs: PolicyRecord[] = fresh.map((e) => ({ kind: "policy-entry", id: e.id, layer: "project", section: e.section, list: e.list, value: e.value, source_sha256: insp.sha256, by: userName(io), at: now.toISOString() }));
        writeGovernance(project, { schema: 1, items: [...gov.items, ...recs] });
        for (const e of fresh) logEvent(project, lock, e.loosens ? "policy.request" : "policy.add", { id: e.id, entry: `${e.section}.${e.list}`, hash: e.hash, file: insp.sha256, by: userName(io), approved: "host-dialog" }, now);
        return { fresh, skipped: incoming.length - fresh.length };
      });
      const tight = result.fresh.filter((e) => !e.loosens);
      const loose = result.fresh.filter((e) => e.loosens);
      const out: Outcome = { ok: true, message: cliMessage("policy.added", `policy add: ${tight.length} tightening entr${tight.length === 1 ? "y" : "ies"} applied, ${loose.length} request${loose.length === 1 ? "" : "s"} pending approval${result.skipped ? `, ${result.skipped} already present` : ""}.`) };
      // Protected and forbidden paths are also host deny rules, written by `smsai sync`; until then only the runner holds them.
      const hostPaths = tight.some((e) => e.section === "protected_paths" || e.section === "forbidden_paths")
        ? ["  run `smsai sync` to add the protected and forbidden paths to the host's settings; until then the runner enforces them at handoff and commit"] : [];
      return print(io, values.json, out, [...tight.map((e) => `  applied ${e.id} ${entryName(e)}: ${e.value}`), ...loose.map((e) => `  request ${e.id} ${entryName(e)}: ${e.value}; approve with: smsai approve request ${e.id} --hash ${e.hash}`), ...hostPaths]);
    }
    case "remove": {
      const { values, positionals } = parse(rest, {});
      if (positionals.length !== 1) throw new UsageError(USAGE);
      const id = positionals[0]!;
      const project = projectDirOf(values);
      const gov = readGovernance(project);
      const rec = gov.items.find((i): i is PolicyRecord => i.kind === "policy-entry" && i.id === id);
      if (!rec) {
        const inLayer = (_name: string, p: PolicyFile | null): boolean => flatten(p).some((e) => e.id === id);
        const layer = inLayer("org", loadOrgPolicy(io)) ? "the organisation layer (~/.smsai/org/), set by an admin outside the chat"
          : inLayer("pack", loadPackPolicy()) ? "the pack's policy.json"
          : flatten(readProjectPolicy(project)).some((e) => e.id === id) ? "the repository's own policy file, not added from the chat; change it through code review"
          : null;
        return print(io, values.json, refusal("policy.not-removed", layer ? `${id} belongs to ${layer}. Only entries added from the chat can be removed here; to be stricter than the pack, add a deny.` : `There is no policy entry ${id} added from the chat.`));
      }
      const now = new Date();
      if (!loosensSection(rec.section)) {
        // Removing a tightening entry (a deny, a protected path, a required stage, a lower budget...) is a loosening: a request each user approves for themselves. The entry stays in the file.
        const hash = removalHash(rec.list, rec.value, rec.section);
        const rid = requestId(hash);
        const pending = gov.items.some((i) => i.kind === "policy-removal" && i.id === rid);
        if (!pending) {
          withLock(join(project, ".smsai"), { command: "smsai policy remove" }, (lock) => {
            const r: RemovalRecord = { kind: "policy-removal", id: rid, layer: "project", target: id, ...(rec.section === "deny" ? {} : { section: rec.section }), list: rec.list, value: rec.value, hash, by: userName(io), at: now.toISOString() };
            writeGovernance(project, { schema: 1, items: [...gov.items, r] });
            logEvent(project, lock, "policy.remove-request", { id: rid, target: id, case: "loosening-request", entry: entryName(rec), added_by: rec.by, requested_by: userName(io), approved: "host-dialog" }, now);
          });
        }
        return print(io, values.json, { ok: true, message: cliMessage("policy.removal-requested", `policy remove: ${id} (${entryName(rec)}) stays in force; removal request ${rid} ${pending ? "was already pending" : "recorded"}. It stops applying only for a user who approves it: smsai approve request ${rid} --hash ${hash}`) });
      }
      withLock(join(project, ".smsai"), { command: "smsai policy remove" }, (lock) => {
        const keep = flatten(readProjectPolicy(project)).filter((e) => e.id !== id);
        writeJsonAtomic(policyPath(project), buildPolicy(keep));
        writeGovernance(project, { schema: 1, items: gov.items.filter((i) => i !== rec) });
        logEvent(project, lock, "policy.remove", { id, case: "tightening-immediate", entry: entryName(rec), added_by: rec.by, removed_by: userName(io), approved: "host-dialog" }, now);
      });
      return print(io, values.json, { ok: true, message: cliMessage("policy.removed", `policy remove: ${id} (${entryName(rec)}) removed (added by ${rec.by}).`) });
    }
    case "requests": {
      const { values } = parse(rest, {});
      const project = projectDirOf(values);
      const reqs = flatten(readProjectPolicy(project)).filter((e) => e.loosens).map((e) => ({ id: e.id, entry: entryName(e), value: e.value, hash: e.hash, approved: requestApproved(io, project, e) }));
      const removals = readGovernance(project).items.filter((i): i is RemovalRecord => i.kind === "policy-removal")
        .map((r) => ({ id: r.id, entry: `remove ${entryName({ section: r.section ?? "deny", list: r.list })}`, value: r.value, hash: r.hash, approved: requestApproved(io, project, r) }));
      if (values.json) io.out(JSON.stringify({ requests: [...reqs, ...removals] }, null, 2));
      else {
        io.out(`requests: ${reqs.length + removals.length}`);
        for (const r of reqs) io.out(`  ${r.id} ${r.entry}: ${r.value}: ${r.approved ? "approved by you" : "pending (not applied for you)"}`);
        for (const r of removals) io.out(`  ${r.id} ${r.entry}: ${r.value}: ${r.approved ? "approved by you (the deny is ignored for you)" : "pending (the deny still applies to you)"}`);
      }
      return 0;
    }
    case "explain": {
      const { values, positionals } = parse(rest, {});
      const kind = KINDS[positionals[0] ?? ""];
      if (!kind || positionals.length < 2) throw new UsageError(USAGE);
      const value = positionals.slice(1).join(" ");
      const project = projectDirOf(values);
      const d = decide(loadLayers(io, project, { pack: loadPackPolicy(), organisation: loadOrgPolicy(io), installed: packageVersion() }), { kind, value });
      if (values.json) io.out(JSON.stringify(d, null, 2));
      else {
        io.out(`${d.decision}: decided by ${d.layer} (${d.rule}): ${d.reason}`);
        if (d.pending?.length) io.out(`  pending requests not approved by you: ${d.pending.join(", ")}`);
      }
      return 0;
    }
    default:
      throw new UsageError(USAGE);
  }
};
