// Policy layers and the decision order (plan section 8, items 10 and 11).
// Order is fixed, not "strictest wins": core protections, then any explicit deny from any layer, then allows
// (pack baseline; organisation allows; project allows only when this user approved the request), then the default deny.
import { createHash } from "node:crypto";
import { commandGlobToRegExp, normalizeCommand, pathGlobToRegExp } from "../core/glob.ts";
import { checkCommandAllow, checkPathAllow, checkPolicy, type Finding } from "./check.ts";

export type LayerName = "pack" | "organisation" | "project";
export type ListName = "commands" | "write_paths" | "read_paths" | "domains";
export const LIST_NAMES: readonly ListName[] = ["commands", "write_paths", "read_paths", "domains"];
export const VALUE_KEY: Record<ListName, string> = { commands: "pattern", write_paths: "pattern", read_paths: "pattern", domains: "domain" };

export interface PolicyEntry { reason: string; [key: string]: unknown }
export type PolicyLists = Partial<Record<ListName, PolicyEntry[]>>;
export interface PolicyFile { schema: 1; /** The SMSAI versions this file is written for; a file the installed SMSAI does not fit loads only its deny entries. */ requires_smsai?: string; allow?: PolicyLists; deny?: PolicyLists }
export type Section = "allow" | "deny";

export interface FlatEntry {
  section: Section;
  list: ListName;
  value: string;
  reason: string;
  /** A deny only tightens; an allow loosens. */
  loosens: boolean;
  /** Identity of the entry: what an approval is pinned to. The reason is not part of it. */
  hash: string;
  /** Request id shown to the user: "R-" and the first 8 hex of the hash. */
  id: string;
}

export const entryHash = (section: Section, list: ListName, value: string): string =>
  createHash("sha256").update(`${section}.${list}\0${value}`).digest("hex");
/** What a user approves to stop a deny applying to them: pinned to the entry and the action "remove". */
export const removalHash = (list: ListName, value: string): string =>
  createHash("sha256").update(`deny.${list}\0${value}\0remove`).digest("hex");
export const requestId = (hash: string): string => `R-${hash.slice(0, 8)}`;

/** Every entry of a policy file in order; the file is assumed to have passed `checkPolicy`. */
export function flatten(p: PolicyFile | null | undefined): FlatEntry[] {
  const out: FlatEntry[] = [];
  if (!p) return out;
  for (const section of ["allow", "deny"] as const) {
    for (const list of LIST_NAMES) {
      for (const e of p[section]?.[list] ?? []) {
        const value = String(e[VALUE_KEY[list]]);
        const hash = entryHash(section, list, value);
        out.push({ section, list, value, reason: e.reason, loosens: section === "allow", hash, id: requestId(hash) });
      }
    }
  }
  return out;
}

export function buildPolicy(entries: readonly FlatEntry[]): PolicyFile {
  const p: PolicyFile = { schema: 1 };
  for (const e of entries) {
    const sec = (p[e.section] ??= {});
    (sec[e.list] ??= []).push({ [VALUE_KEY[e.list]]: e.value, reason: e.reason });
  }
  return p;
}

export interface Layer {
  name: LayerName;
  policy: PolicyFile | null;
  /** Project layer only: does this user's approval cover the allow request? Absent means every allow applies. */
  approved?: (e: FlatEntry) => boolean;
  /** Project layer only: has this user approved removing this deny? Then it is ignored for them (removing a tightening is a loosening). */
  removalApproved?: (e: FlatEntry) => boolean;
}

export interface Call { kind: ListName; value: string }
export interface Decision {
  decision: "allow" | "deny";
  /** "core" for the core protections, a layer name, or "default". */
  layer: LayerName | "core" | "default";
  rule: string;
  reason: string;
  /** An allow request in the project file that this user has not approved (reported, never applied). */
  pending?: string[];
}

function matches(list: ListName, pattern: string, value: string): boolean {
  if (list === "commands") return commandGlobToRegExp(normalizeCommand(pattern)).test(normalizeCommand(value));
  if (list === "domains") return pattern.trim().toLowerCase() === value.trim().toLowerCase();
  return pathGlobToRegExp(pattern.trim().replace(/^(\.\/)+/, "")).test(value.trim().replace(/^(\.\/)+/, ""));
}

/** The core protections hit by one concrete call. Reading is held only by P1 (secrets); writing by every protected area. */
export function coreHits(call: Call): string[] {
  const issues = call.kind === "commands" ? checkCommandAllow(call.value)
    : call.kind === "domains" ? []
    : checkPathAllow(call.value).filter((i) => call.kind === "write_paths" || i.rule === "core-protection-P1" || i.rule === "outside-project");
  return issues.filter((i) => i.rule.startsWith("core-protection-") || i.rule === "outside-project").map((i) => `${i.rule}: ${i.message}`);
}

export function decide(layers: readonly Layer[], call: Call): Decision {
  const core = coreHits(call);
  if (core.length > 0) return { decision: "deny", layer: "core", rule: core[0]!.split(":")[0]!, reason: core[0]!.slice(core[0]!.indexOf(":") + 2) };
  const flat = layers.map((l) => ({ layer: l, entries: flatten(l.policy).filter((e) => e.list === call.kind && matches(call.kind, e.value, call.value)) }));
  for (const { layer, entries } of flat) {
    const d = entries.find((e) => e.section === "deny" && !layer.removalApproved?.(e));
    if (d) return { decision: "deny", layer: layer.name, rule: `deny.${d.list}: ${d.value}`, reason: d.reason };
  }
  const pending: string[] = [];
  for (const { layer, entries } of flat) {
    for (const a of entries.filter((e) => e.section === "allow")) {
      if (layer.approved && !layer.approved(a)) {
        pending.push(a.id);
        continue;
      }
      // The organisation floor: an allow of a lower layer needs no extra check here, because org denies were handled above.
      return { decision: "allow", layer: layer.name, rule: `allow.${a.list}: ${a.value}`, reason: a.reason, ...(pending.length ? { pending } : {}) };
    }
  }
  // Plan section 8 item 14, P7: deny by default covers change-making actions. Reading the project is not blocked unless a deny
  // (core P1 secrets above, or a layer's deny) says so (R3).
  if (call.kind === "read_paths") return { decision: "allow", layer: "default", rule: "default-read", reason: "reading the project is not denied by default; only secret and protected paths are", ...(pending.length ? { pending } : {}) };
  return { decision: "deny", layer: "default", rule: "default-deny", reason: "nothing allows it", ...(pending.length ? { pending } : {}) };
}

/** Policy hash written to the audit log at run start: the layers, canonicalised (entries sorted). */
export function policyHash(layers: readonly Layer[]): string {
  const lines = layers.flatMap((l) => flatten(l.policy).map((e) => `${l.name}\0${e.section}.${e.list}\0${e.value}\0${e.reason}`)).sort();
  return createHash("sha256").update(lines.join("\n")).digest("hex");
}

/** Validate a layer's file (R14 for allows; reasons required; schema). */
export const validateLayer = (policy: unknown): Finding[] => checkPolicy(policy);
