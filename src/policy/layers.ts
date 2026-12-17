// Policy layers and the decision order (plan section 8, items 10 and 11).
// Order is fixed, not "strictest wins": core protections, then any explicit deny from any layer, then allows
// (pack baseline; organisation allows; project allows only when this user approved the request), then the default deny.
import { createHash } from "node:crypto";
import { commandGlobToRegExp, normalizeCommand, pathGlobToRegExp } from "../core/glob.ts";
import { checkCommandAllow, checkPathAllow, checkPolicy, KIND_SECTIONS, type Finding } from "./check.ts";

export type LayerName = "pack" | "organisation" | "project";
export type ListName = "commands" | "write_paths" | "read_paths" | "domains";
export const LIST_NAMES: readonly ListName[] = ["commands", "write_paths", "read_paths", "domains"];
export const VALUE_KEY: Record<ListName, string> = { commands: "pattern", write_paths: "pattern", read_paths: "pattern", domains: "domain" };

/** The other policy kinds (plan section 8 items 11 and 12). Each is a top-level list of entries with a required reason. */
export type KindName = (typeof KIND_SECTIONS)[number];
export const KIND_NAMES: readonly KindName[] = KIND_SECTIONS;

export interface PolicyEntry { reason: string; [key: string]: unknown }
export type PolicyLists = Partial<Record<ListName, PolicyEntry[]>>;
export type PolicyFile = { schema: 1; /** The SMSAI versions this file is written for; a file the installed SMSAI does not fit loads only its tightening entries. */ requires_smsai?: string; allow?: PolicyLists; deny?: PolicyLists } & { [K in KindName]?: PolicyEntry[] };
export type Section = "allow" | "deny" | KindName;
/** Plan line 760: an allow, a network domain and a new check command loosen; a deny, a protected path, a required stage and a lower budget tighten. */
export const loosensSection = (s: Section): boolean => s === "allow" || s === "check_commands";
/** Plan item 12 strengths: the check commands are "checked"; everything else in the schema is "enforced". */
export const strengthOf = (s: Section): "enforced" | "checked" => (s === "check_commands" ? "checked" : "enforced");

/** `allow.commands`, `deny.domains`, or the kind's own name (`protected_paths`). */
export const entryName = (e: { section: string; list: string }): string => (e.section === "allow" || e.section === "deny" ? `${e.section}.${e.list}` : e.section);

/** The identity fields of each structured kind, in a fixed order: what an approval is pinned to. */
const IDENTITY: Partial<Record<KindName, readonly string[]>> = {
  budgets: ["scope", "id", "warn_tokens", "pause_tokens", "limit"],
  branch_rules: ["rule", "value"],
  check_commands: ["name", "command", "gate", "paths"],
};
const SINGLE: Partial<Record<KindName, string>> = { protected_paths: "pattern", forbidden_paths: "pattern", required_stages: "stage" };
/** The value an entry of a kind is known by: its one field, or the identity fields as canonical JSON. */
export function kindValue(kind: KindName, e: PolicyEntry): string {
  const single = SINGLE[kind];
  if (single) return String(e[single]);
  const o: Record<string, unknown> = {};
  for (const k of IDENTITY[kind] ?? []) if (e[k] !== undefined) o[k] = e[k];
  return JSON.stringify(o);
}

export interface FlatEntry {
  section: Section;
  /** One of the four lists for allow and deny; the kind's own name for the other kinds. */
  list: ListName | KindName;
  value: string;
  reason: string;
  /** The entry as written, for the kinds with several fields. */
  raw?: PolicyEntry;
  /** A deny only tightens; an allow loosens. */
  loosens: boolean;
  /** Identity of the entry: what an approval is pinned to. The reason is not part of it. */
  hash: string;
  /** Request id shown to the user: "R-" and the first 8 hex of the hash. */
  id: string;
}

export const entryHash = (section: Section, list: string, value: string): string =>
  createHash("sha256").update(`${section}.${list}\0${value}`).digest("hex");
/** What a user approves to stop a deny applying to them: pinned to the entry and the action "remove". */
export const removalHash = (list: string, value: string, section: Section = "deny"): string =>
  createHash("sha256").update(`${section}.${list}\0${value}\0remove`).digest("hex");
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
        out.push({ section, list, value, reason: e.reason, loosens: loosensSection(section), hash, id: requestId(hash) });
      }
    }
  }
  for (const kind of KIND_NAMES) {
    for (const e of p[kind] ?? []) {
      const value = kindValue(kind, e);
      const hash = entryHash(kind, kind, value);
      out.push({ section: kind, list: kind, value, reason: e.reason, raw: e, loosens: loosensSection(kind), hash, id: requestId(hash) });
    }
  }
  return out;
}

export function buildPolicy(entries: readonly FlatEntry[]): PolicyFile {
  const p: PolicyFile = { schema: 1 };
  for (const e of entries) {
    if (e.section !== "allow" && e.section !== "deny") {
      (p[e.section] ??= []).push({ ...(e.raw ?? { reason: e.reason }) });
      continue;
    }
    const list = e.list as ListName;
    const sec = (p[e.section] ??= {});
    (sec[list] ??= []).push({ [VALUE_KEY[list]]: e.value, reason: e.reason });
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
  // Protected paths (no write) and forbidden paths (no read, no write) act as denies of any layer, before the allows.
  if (call.kind === "write_paths" || call.kind === "read_paths") {
    const hit = pathPolicyHit(layers, call.value, call.kind === "write_paths" ? "write" : "read");
    if (hit) return { decision: "deny", layer: hit.layer, rule: `${hit.kind}: ${hit.pattern}`, reason: hit.reason };
  }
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

export interface KindEntry extends FlatEntry { layer: LayerName }
/**
 * The entries of one kind that are in force for this user. A tightening entry applies at once, unless this user approved
 * its removal; a loosening one (a check command) applies only where the layer's approval covers it (the pack and the
 * organisation have none to ask for).
 */
export function activeEntries(layers: readonly Layer[], kind: KindName): KindEntry[] {
  const out: KindEntry[] = [];
  for (const l of layers) {
    for (const e of flatten(l.policy).filter((x) => x.section === kind)) {
      if (e.loosens ? l.approved && !l.approved(e) : l.removalApproved?.(e)) continue;
      out.push({ ...e, layer: l.name });
    }
  }
  return out;
}
/** Entries of loosening kinds waiting for this user's approval: reported, never applied. */
export function pendingEntries(layers: readonly Layer[], kind: KindName): FlatEntry[] {
  return layers.flatMap((l) => flatten(l.policy).filter((x) => x.section === kind && x.loosens && l.approved && !l.approved(x)));
}

const norm = (p: string): string => p.trim().replace(/\\/g, "/").replace(/^(\.\/)+/, "").replace(/\/+$/, "");
/** Does a path pattern cover a path, or a folder above it? `dir/**`, `dir/`, `dir` and a glob all cover the files under them. */
export function patternCovers(pattern: string, path: string): boolean {
  const pat = norm(pattern), p = norm(path);
  if (pathGlobToRegExp(pat).test(p)) return true;
  if (!/[*?[]/.test(pat) && p.startsWith(`${pat}/`)) return true;
  return false;
}
/** The first protected path (for a write) or forbidden path (for a write or a read) that covers `path`, from any layer. */
export function pathPolicyHit(layers: readonly Layer[], path: string, mode: "write" | "read"): { kind: "protected_paths" | "forbidden_paths"; layer: LayerName; pattern: string; reason: string } | null {
  const kinds: Array<"protected_paths" | "forbidden_paths"> = mode === "write" ? ["forbidden_paths", "protected_paths"] : ["forbidden_paths"];
  for (const kind of kinds) {
    const e = activeEntries(layers, kind).find((x) => patternCovers(x.value, path));
    if (e) return { kind, layer: e.layer, pattern: e.value, reason: e.reason };
  }
  return null;
}

/** Policy hash written to the audit log at run start: the layers, canonicalised (entries sorted). */
export function policyHash(layers: readonly Layer[]): string {
  const lines = layers.flatMap((l) => flatten(l.policy).map((e) => `${l.name}\0${e.section}.${e.list}\0${e.value}\0${e.reason}`)).sort();
  return createHash("sha256").update(lines.join("\n")).digest("hex");
}

/** Validate a layer's file (R14 for allows; reasons required; schema). */
export const validateLayer = (policy: unknown): Finding[] => checkPolicy(policy);
