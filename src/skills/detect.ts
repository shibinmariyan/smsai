// Install by detection (S3; plan section 5 "Install by detection", R40, R42, rule 6). Pure functions: confirmed facts and a
// file list in, suggestions out. The user confirms the suggestions (decision S1); nothing is installed here.
import { createHash } from "node:crypto";
import { pathGlobToRegExp } from "../core/glob.ts";
import { parseToml, type TomlTable } from "../toml/toml.ts";
import { loadSkills, type Skill } from "./skills.ts";

/** The 13 always-installed process skills (plan section 5 catalog). They are never suggested, because they are always installed. */
export const PROCESS_SKILLS: readonly string[] = [
  "project-facts", "handoff", "implementation-checklist", "code-review", "security-review", "test-strategy", "database-change",
  "brd", "feature-breakdown", "tdd-design", "capability-mapping", "lld-design", "bug-report",
];

/**
 * Stack ids the init scan records (src/init/scan.ts `stack(...)`) that a catalog stack skill covers. A detected_by match on
 * a file is the main signal; this map covers a stack whose fact came from a file that detected_by does not list (setup.py).
 */
const STACK_SKILL_BY_ID: Record<string, string> = { typescript: "stack-js-ts", javascript: "stack-js-ts", python: "stack-python" };

export interface FactLike {
  value?: unknown;
  source?: unknown;
}
export interface StackFactLike {
  value: { id: string; label: string; stackSkill?: boolean; message?: string };
  source?: string;
}
export interface FactsLike {
  stacks?: StackFactLike[];
  workspaceTools?: FactLike[];
}

/** Facts whose `value` is itself a project-relative file path. */
const FILE_VALUED = ["docker", "ci", "infrastructure", "envTemplates", "instructionFiles", "prTemplates"];

/** Project-relative files the facts name: every fact's `source`, plus the values of the file-valued lists. */
export function factFiles(facts: object): string[] {
  const out = new Set<string>();
  for (const [key, list] of Object.entries(facts)) {
    if (!Array.isArray(list)) continue;
    for (const item of list as FactLike[]) {
      if (!item || typeof item !== "object") continue;
      if (typeof item.source === "string" && !item.source.startsWith("git ")) out.add(item.source);
      if (FILE_VALUED.includes(key) && typeof item.value === "string") out.add(item.value);
    }
  }
  return [...out].sort();
}

const matchers = new Map<string, RegExp>();
function re(glob: string): RegExp {
  let r = matchers.get(glob);
  if (!r) matchers.set(glob, (r = pathGlobToRegExp(glob)));
  return r;
}
const baseName = (p: string): string => p.slice(p.lastIndexOf("/") + 1);
/** A pattern without a slash matches the file name at any depth (`requirements*.txt`); one with a slash matches the path. */
export function matchesPattern(path: string, pattern: string): boolean {
  return pattern.includes("/") ? re(pattern).test(path) : re(pattern).test(baseName(path));
}
const firstMatches = (files: readonly string[], patterns: readonly string[], limit = 3): string[] => {
  const hits: string[] = [];
  for (const f of files) {
    if (patterns.some((p) => matchesPattern(f, p))) hits.push(f);
    if (hits.length >= limit) break;
  }
  return hits;
};
const stringArray = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export type SuggestionKind = "stack" | "infra" | "topic";
export interface SkillSuggestion {
  skill: string;
  kind: SuggestionKind;
  /** Why it is suggested, in one line. */
  reason: string;
  /** Up to three project files that triggered it. */
  evidence: string[];
}

export type TargetKind = "desktop" | "mobile";
export interface PlatformTarget {
  /** Project-relative folder of the package ("." for the root). */
  package: string;
  kind: TargetKind;
  /** windows, macos, linux, ios, android, or the framework when it does not say (electron, tauri, javafx, compose-desktop). */
  platform: string;
  /** File the target was read from. */
  source: string;
}

export interface VersionFlag {
  skill: string;
  reference: string;
  /** reference-older: written for an older major than the project uses (the rule-6 flag). unknown: one side is not parseable. */
  status: "reference-older" | "unknown";
  message: string;
}

export interface Suggestions {
  suggested: SkillSuggestion[];
  /** "no stack skill for <stack>" for each detected stack the catalog does not cover (R42). Reported, never refused. */
  noStackSkill: Array<{ id: string; label: string; message: string }>;
  targets: PlatformTarget[];
  versionFlags: VersionFlag[];
  /** Catalog skills that no file or fact can decide (added when an approved design needs one, plan section 5). */
  notDetectable: string[];
  /** sha256 of the facts hash plus the suggested names: what `smsai skill confirm --hash` binds to. */
  hash: string;
}

export interface SuggestInput {
  facts: FactsLike;
  /** sha256 of the confirmed facts.json bytes. */
  factsSha256: string;
  /** Extra project-relative files (a project index), unioned with the files the facts name. */
  files?: readonly string[];
  /** Reads a project-relative text file; null when absent or unreadable. Needed for targets and versions. */
  read?: (rel: string) => string | null;
  skills: readonly Skill[];
}

export const suggestionHash = (factsSha256: string, names: readonly string[]): string =>
  createHash("sha256").update(JSON.stringify({ facts_sha256: factsSha256, skills: [...names].sort() })).digest("hex");

export function suggestSkills(input: SuggestInput): Suggestions {
  const files = [...new Set([...factFiles(input.facts), ...(input.files ?? [])])].sort();
  const suggested: SkillSuggestion[] = [];
  const notDetectable: string[] = [];
  const catalog = new Map(input.skills.map((s) => [s.name, s]));
  const add = (s: SkillSuggestion): void => void (suggested.some((x) => x.skill === s.skill) || suggested.push(s));

  // Stack skills: detected_by, plus the stack fact's id.
  const stacks = input.facts.stacks ?? [];
  for (const s of input.skills.filter((k) => k.name.startsWith("stack-"))) {
    const hits = firstMatches(files, stringArray(s.meta["detected_by"]));
    if (hits.length > 0) add({ skill: s.name, kind: "stack", reason: `detected by ${hits[0]}`, evidence: hits });
  }
  const noStackSkill: Suggestions["noStackSkill"] = [];
  for (const f of stacks) {
    const { id, label } = f.value;
    const mapped = STACK_SKILL_BY_ID[id];
    if (f.value.stackSkill && mapped && catalog.has(mapped)) {
      add({ skill: mapped, kind: "stack", reason: `${label} detected`, evidence: f.source ? [f.source] : [] });
    } else if (!noStackSkill.some((n) => n.id === id)) {
      noStackSkill.push({ id, label, message: `no stack skill for ${label}` });
    }
  }

  // Infrastructure and topic skills: triggers.paths (infra detected_by entries are descriptions such as "Kubernetes manifests").
  for (const s of input.skills) {
    if (PROCESS_SKILLS.includes(s.name) || s.name.startsWith("stack-")) continue;
    const kind: SuggestionKind = s.name.startsWith("infra-") ? "infra" : "topic";
    const paths = stringArray((s.meta["triggers"] as { paths?: unknown } | undefined)?.paths);
    if (paths.length === 0) {
      if (s.name === "repo-strategy" && (input.facts.workspaceTools ?? []).length > 0) {
        const tools = (input.facts.workspaceTools ?? []).map((t) => String(t.value)).slice(0, 3);
        add({ skill: s.name, kind, reason: `workspace tool detected: ${tools.join(", ")}`, evidence: (input.facts.workspaceTools ?? []).flatMap((t) => (typeof t.source === "string" ? [t.source] : [])).slice(0, 3) });
      } else notDetectable.push(s.name);
      continue;
    }
    const hits = firstMatches(files, paths);
    if (hits.length > 0) add({ skill: s.name, kind, reason: `files match its path triggers (${hits[0]})`, evidence: hits });
  }

  const read = input.read ?? ((): null => null);
  const targets = detectPlatformTargets(files, read);
  if (targets.some((t) => t.kind === "desktop") && catalog.has("desktop-architecture")) {
    const t = targets.find((x) => x.kind === "desktop")!;
    add({ skill: "desktop-architecture", kind: "topic", reason: `desktop target: ${t.platform} in ${t.package}`, evidence: [t.source] });
  }
  suggested.sort((a, b) => (a.skill < b.skill ? -1 : 1));
  const chosen = new Set(suggested.map((s) => s.skill));
  const versions = readDependencyVersions(files, read);
  const versionFlags = versionFlagsFor(input.skills.filter((s) => chosen.has(s.name)), versions);
  return {
    suggested, noStackSkill, targets, versionFlags,
    notDetectable: notDetectable.sort(), hash: suggestionHash(input.factsSha256, suggested.map((s) => s.skill)),
  };
}

// ---- platform targets (plan section 5, "Platform targets") -----------------------------------------------------------------------------
const dirOf = (rel: string): string => (rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "");
const pkgOf = (dir: string): string => (dir === "" ? "." : dir);

/**
 * Desktop and mobile targets from the signals plan section 5 names; nothing else is detected (server and web targets are not
 * specified there). Each (package, platform) pair is its own target, so an iOS and a macOS target in one Xcode project, or a
 * mobile and a desktop target in one Flutter project, are separate entries.
 */
export function detectPlatformTargets(files: readonly string[], read: (rel: string) => string | null): PlatformTarget[] {
  const out: PlatformTarget[] = [];
  const add = (dir: string, kind: TargetKind, platform: string, source: string): void => {
    if (!out.some((t) => t.package === pkgOf(dir) && t.platform === platform)) out.push({ package: pkgOf(dir), kind, platform, source });
  };
  const set = new Set(files);
  for (const f of files) {
    const b = baseName(f);
    const dir = dirOf(f);
    if (b === "package.json") {
      const deps = parseJsonObject(read(f));
      if (deps && depSection(deps).has("electron")) add(dir, "desktop", "electron", f);
    } else if (b === "tauri.conf.json" && baseName(dir) === "src-tauri") {
      add(dirOf(dir), "desktop", "tauri", f);
    } else if (/\.csproj$/.test(b)) {
      const text = read(f) ?? "";
      for (const p of ["UseWPF", "UseWindowsForms", "UseWinUI"]) if (new RegExp(`<${p}>\\s*true\\s*</${p}>`, "i").test(text)) add(dir, "desktop", "windows", f);
      if (/<UseMaui>\s*true\s*</i.test(text)) {
        const tfm = /<TargetFrameworks?>([^<]*)</i.exec(text)?.[1] ?? "";
        if (/-windows/i.test(tfm)) add(dir, "desktop", "windows", f);
        if (/-maccatalyst|-macos/i.test(tfm)) add(dir, "desktop", "macos", f);
      }
    } else if (b === "Package.swift") {
      const text = read(f) ?? "";
      if (/\.macOS\s*\(/.test(text)) add(dir, "desktop", "macos", f);
      if (/\.iOS\s*\(/.test(text)) add(dir, "mobile", "ios", f);
    } else if (b === "project.pbxproj" && /\.xcodeproj$/.test(baseName(dir))) {
      const text = read(f) ?? "";
      if (/SDKROOT\s*=\s*macosx|SUPPORTED_PLATFORMS\s*=\s*"?[^;]*macosx/.test(text)) add(dirOf(dir), "desktop", "macos", f);
      if (/SDKROOT\s*=\s*iphoneos|SUPPORTED_PLATFORMS\s*=\s*"?[^;]*iphoneos/.test(text)) add(dirOf(dir), "mobile", "ios", f);
    } else if (b === "pubspec.yaml") {
      for (const p of ["windows", "macos", "linux"]) if ([...set].some((x) => x.startsWith(`${dir === "" ? "" : `${dir}/`}${p}/`))) add(dir, "desktop", p, f);
      for (const p of ["android", "ios"]) if ([...set].some((x) => x.startsWith(`${dir === "" ? "" : `${dir}/`}${p}/`))) add(dir, "mobile", p, f);
    } else if (/^build\.gradle(\.kts)?$/.test(b)) {
      const text = read(f) ?? "";
      if (/org\.openjfx/.test(text)) add(dir, "desktop", "javafx", f);
      if (/compose\.desktop|org\.jetbrains\.compose/.test(text) && /desktop/.test(text)) add(dir, "desktop", "compose-desktop", f);
    }
  }
  return out.sort((a, b) => (a.package + a.platform < b.package + b.platform ? -1 : 1));
}

function parseJsonObject(text: string | null): Record<string, unknown> | null {
  if (text === null) return null;
  try {
    const v: unknown = JSON.parse(text);
    return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
const DEP_KEYS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];
function depSection(pkg: Record<string, unknown>): Map<string, string> {
  const m = new Map<string, string>();
  for (const k of DEP_KEYS) {
    const d = pkg[k];
    if (d && typeof d === "object" && !Array.isArray(d)) for (const [n, v] of Object.entries(d)) if (typeof v === "string") m.set(n, v);
  }
  return m;
}

// ---- dependency versions and the rule-6 flag ---------------------------------------------------------------------------------------------
export interface DependencyVersion {
  /** The declared range or pin, as written; null when none was written. */
  declared: string | null;
  source: string;
}

/** Declared dependency versions from package.json, pyproject.toml and requirements*.txt. Ranges are as written; lockfiles are not read. */
export function readDependencyVersions(files: readonly string[], read: (rel: string) => string | null): Map<string, DependencyVersion[]> {
  const out = new Map<string, DependencyVersion[]>();
  const put = (name: string, declared: string | null, source: string): void => {
    const list = out.get(name) ?? out.set(name, []).get(name)!;
    list.push({ declared, source });
  };
  for (const f of files) {
    const b = baseName(f);
    if (b === "package.json") {
      const pkg = parseJsonObject(read(f));
      if (pkg) for (const [n, v] of depSection(pkg)) put(n, v, f);
    } else if (b === "pyproject.toml") {
      const text = read(f);
      if (text === null) continue;
      let doc: TomlTable;
      try {
        doc = parseToml(text, f);
      } catch {
        continue;
      }
      const project = doc["project"] as TomlTable | undefined;
      const deps = project?.["dependencies"];
      if (Array.isArray(deps)) for (const d of deps) if (typeof d === "string") putRequirement(d, f, put);
      const poetry = ((doc["tool"] as TomlTable | undefined)?.["poetry"] as TomlTable | undefined)?.["dependencies"];
      if (poetry && typeof poetry === "object" && !Array.isArray(poetry)) {
        for (const [n, v] of Object.entries(poetry as TomlTable)) {
          if (n.toLowerCase() === "python") continue;
          put(pyName(n), typeof v === "string" ? v : v && typeof v === "object" && !Array.isArray(v) && typeof (v as TomlTable)["version"] === "string" ? String((v as TomlTable)["version"]) : null, f);
        }
      }
    } else if (/^requirements[^/]*\.txt$/.test(b)) {
      const text = read(f);
      if (text !== null) for (const line of text.split("\n")) putRequirement(line, f, put);
    }
  }
  return out;
}
const pyName = (n: string): string => n.toLowerCase().replace(/[-_.]+/g, "-");
function putRequirement(line: string, source: string, put: (n: string, d: string | null, s: string) => void): void {
  const t = line.split("#")[0]!.trim();
  const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)\s*(?:\[[^\]]*\])?\s*([<>=!~].*)?$/.exec(t.split(";")[0]!.trim());
  if (m) put(pyName(m[1]!), m[2]?.trim() || null, source);
}

/**
 * The major version a declaration pins or follows, or null when it cannot be told: a lower bound (`>=`), a union (`||`), `*`,
 * `latest`, a tag or workspace reference. npm `^`/`~` and exact pins, and Python `==`, `===` and `~=`, name a major.
 */
export function parseMajor(declared: string | null): number | null {
  if (declared === null) return null;
  const d = declared.trim();
  if (d.includes("||") || d.includes(",") || /\s/.test(d.replace(/^[\^~=v]+\s*/, ""))) return null;
  const m = /^(?:\^|~=?|===?|v)?\s*(\d+)(?:\.(?:\d+|x|\*))?(?:\.(?:\d+|x|\*))?(?:[-+][0-9A-Za-z.+-]*)?$/.exec(d);
  return m ? Number(m[1]) : null;
}

/**
 * Majors a `written_for` text names for `product`: "React 18/19" -> [18, 19]; "Angular 17-19" -> [17, 18, 19];
 * "Express 4 and 5" -> [4, 5]. Null when the text names no number after the product ("current stable").
 */
export function writtenForMajors(writtenFor: string, product: string): number[] | null {
  const esc = product.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = new RegExp(`${esc}\\s+v?(\\d+(?:\\.\\d+|\\.x)*(?:\\s*(?:[/,]|-|and|or)\\s*\\d+(?:\\.\\d+|\\.x)*)*)`, "i").exec(writtenFor);
  if (!m) return null;
  const spec = m[1]!;
  const range = /^(\d+)(?:\.\d+|\.x)*\s*-\s*(\d+)(?:\.\d+|\.x)*$/.exec(spec);
  if (range) {
    const [lo, hi] = [Number(range[1]), Number(range[2])];
    return hi >= lo && hi - lo < 50 ? Array.from({ length: hi - lo + 1 }, (_, i) => lo + i) : null;
  }
  const majors = spec.split(/\s*(?:[/,]|and|or)\s*/).map((p) => /^(\d+)/.exec(p)?.[1]).filter((x): x is string => x !== undefined).map(Number);
  return majors.length > 0 ? majors : null;
}

/** reference file stem -> [product name as `written_for` writes it, dependency names that mean the project uses it]. */
const REFERENCE_PRODUCTS: Record<string, { product: string; deps: string[] }> = {
  react: { product: "React", deps: ["react"] },
  nextjs: { product: "Next.js", deps: ["next"] },
  angular: { product: "Angular", deps: ["@angular/core"] },
  vue: { product: "Vue", deps: ["vue"] },
  nestjs: { product: "NestJS", deps: ["@nestjs/core"] },
  "node-express": { product: "Express", deps: ["express"] },
  electron: { product: "Electron", deps: ["electron"] },
  tauri: { product: "Tauri", deps: ["@tauri-apps/api", "@tauri-apps/cli"] },
  fastapi: { product: "FastAPI", deps: ["fastapi"] },
  django: { product: "Django", deps: ["django"] },
  flask: { product: "Flask", deps: ["flask"] },
  sqlalchemy: { product: "SQLAlchemy", deps: ["sqlalchemy"] },
};

/**
 * Rule 6: a reference written for an older major than the project uses is flagged. Only a reference whose framework the project
 * declares is considered. When the project's major or the reference's majors cannot be read, the status is "unknown".
 */
export function versionFlagsFor(skills: readonly Skill[], versions: Map<string, DependencyVersion[]>): VersionFlag[] {
  const out: VersionFlag[] = [];
  for (const s of skills) {
    for (const r of s.references) {
      const info = REFERENCE_PRODUCTS[r.name];
      if (!info) continue;
      const declared = info.deps.flatMap((d) => versions.get(d) ?? []);
      if (declared.length === 0) continue;
      const writtenFor = typeof r.meta["written_for"] === "string" ? r.meta["written_for"] : "";
      const written = writtenForMajors(writtenFor, info.product);
      const project = declared.map((d) => parseMajor(d.declared));
      const where = declared[0]!.source;
      const flag = (status: VersionFlag["status"], message: string): void => void out.push({ skill: s.name, reference: r.name, status, message });
      if (written === null) flag("unknown", `${s.name}/${r.name}: its written_for ("${writtenFor}") names no ${info.product} major version, so it cannot be compared with the project`);
      else if (project.some((m) => m === null)) flag("unknown", `${s.name}/${r.name}: the project's ${info.product} version is not a readable major in ${where} (${declared.map((d) => d.declared ?? "no version").join(", ")})`);
      else {
        const newest = Math.max(...(project as number[]));
        if (newest > Math.max(...written)) flag("reference-older", `${s.name}/${r.name} was written for ${info.product} ${written.join("/")}; the project declares ${newest} (${where})`);
      }
    }
  }
  return out;
}

/** Load the skill catalog for suggestions. */
export const loadCatalog = (dir: string): Skill[] => loadSkills(dir).skills;
