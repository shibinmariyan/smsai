// Project governance store: what was added from the chat (plan section 8, item 12, "Adding rules and policies from the chat").
//   .smsai/rules/<ID>.md       an added instructed rule (copied after approval)
//   .smsai/policy.json         the project policy layer (tightening entries apply; allow entries are requests)
//   .smsai/governance.json     who added what and when: source layer, id, hash. `remove` works only on what is recorded here.
// Approvals of allow requests live in ~/.smsai/approvals/<project>.json (subject "request"), written by `smsai approve`.
import { excludedBy } from "../upgrade/compat.ts";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readJson, writeJsonAtomic } from "../core/json-file.ts";
import { appendEvent } from "../core/audit-log.ts";
import type { Lock } from "../core/lock.ts";
import { approvalsPath, type Io } from "./common.ts";
import { loosensSection, removalHash, requestId, type FlatEntry, type Layer, type PolicyFile, type Section } from "../policy/layers.ts";

export const POLICY_FILE = ".smsai/policy.json";
export const GOVERNANCE_FILE = ".smsai/governance.json";
export const RULES_DIR = ".smsai/rules";

export interface RuleRecord {
  kind: "rule";
  id: string;
  layer: "project";
  sha256: string;
  version: string;
  roles: string[];
  stages: string[];
  by: string;
  at: string;
}
export interface PolicyRecord {
  kind: "policy-entry";
  /** R-xxxxxxxx */
  id: string;
  layer: "project";
  section: Section;
  list: string;
  value: string;
  /** Hash of the policy file it came from. */
  source_sha256: string;
  by: string;
  at: string;
}
/** A request to stop a tightening entry applying (a deny, a protected path, a required stage, a lower budget...; plan item 12: removing a tightening entry is a loosening). The entry itself stays in the file. */
export interface RemovalRecord {
  kind: "policy-removal";
  /** R-xxxxxxxx over <section>.<list>, the value and "remove". */
  id: string;
  layer: "project";
  /** The id of the entry it targets. */
  target: string;
  /** The section of the entry; absent in records written before the other kinds existed (a deny). */
  section?: Section;
  list: string;
  value: string;
  hash: string;
  by: string;
  at: string;
}
export interface GovernanceFile { schema: 1; items: Array<RuleRecord | PolicyRecord | RemovalRecord> }

export const governancePath = (project: string): string => join(project, GOVERNANCE_FILE);
export const policyPath = (project: string): string => join(project, POLICY_FILE);

export function readGovernance(project: string): GovernanceFile {
  const f = governancePath(project);
  if (!existsSync(f)) return { schema: 1, items: [] };
  const v = readJson(f) as GovernanceFile;
  if (!v || v.schema !== 1 || !Array.isArray(v.items)) throw new Error(`${f}: not a schema 1 governance file`);
  return v;
}

export const writeGovernance = (project: string, g: GovernanceFile): void => writeJsonAtomic(governancePath(project), g);

export function readProjectPolicy(project: string): PolicyFile | null {
  const f = policyPath(project);
  return existsSync(f) ? (readJson(f) as PolicyFile) : null;
}

/** Has this user approved the allow request? (`smsai approve request <id> --hash <entry hash>` records subject "request".) */
export function requestApproved(io: Io, project: string, e: Pick<FlatEntry, "id" | "hash">): boolean {
  const f = approvalsPath(io, project);
  if (!existsSync(f)) return false;
  try {
    const v = JSON.parse(readFileSync(f, "utf8")) as { approvals?: Array<{ subject: string; ref: string; sha256: string }> };
    return (v.approvals ?? []).some((a) => a.subject === "request" && a.ref === e.id && a.sha256 === e.hash);
  } catch {
    return false;
  }
}

/** The layers as the decision order sees them: the pack and organisation files when present, then the project file with its approvals. */
export function loadLayers(io: Io, project: string, opts: { pack?: PolicyFile | null; organisation?: PolicyFile | null; installed?: string } = {}): Layer[] {
  // `requires_smsai` on a policy file: when the installed SMSAI is outside the range, the file's loosening entries (allows and
  // check commands, `loosensSection`) are not loaded. Its tightening entries still apply: dropping one would loosen the policy,
  // and an unreadable range is treated the same way.
  const fit = (p: PolicyFile | null): PolicyFile | null => {
    if (!p || opts.installed === undefined || excludedBy(p.requires_smsai, opts.installed) === null) return p;
    return Object.fromEntries(Object.entries(p).filter(([k]) => k === "schema" || k === "requires_smsai" || !loosensSection(k as Section))) as PolicyFile;
  };
  return [
    { name: "organisation", policy: fit(opts.organisation ?? null) },
    { name: "pack", policy: opts.pack ?? null },
    { name: "project", policy: fit(readProjectPolicy(project)), approved: (e) => requestApproved(io, project, e),
      removalApproved: (e) => { const h = removalHash(e.list, e.value, e.section); return requestApproved(io, project, { id: requestId(h), hash: h }); } },
  ];
}

/** One audit entry inside the runner lock: short facts only (who, what, hash). */
export function logEvent(project: string, lock: Lock, event: string, detail: Record<string, string | number | boolean>, now: Date): void {
  appendEvent(join(project, ".smsai"), lock, { event, outcome: "ok", detail }, now);
}
