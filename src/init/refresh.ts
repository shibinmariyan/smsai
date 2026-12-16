// `smsai init --refresh` and `--rebuild` (plan section 7, "smsai init": Refresh; "Code map").
// No model, no network, writes only under `.smsai/`.
//
// Refresh rescans in memory, then merges the result into the existing `facts.json` fact by fact:
//  - A fact whose source file has the same hash as when it was recorded (and is outside every refreshed scope below) is
//    kept as it is, byte for byte, including any hand edit, so confirmation survives.
//  - A fact with no recorded hash (the scan only listed its file) counts as unchanged while the file exists.
//  - A fact whose source changed, appeared or vanished, and git facts are taken from the
//    new scan; where the new fact equals the old one (same list, source and value, same hash) the old object is kept.
//  - Scope: a changed manifest, lock, tsconfig or workspace file refreshes every fact whose source is in that package's
//    folder (and below it). A root-level one, or a workspace tool file (pnpm-workspace.yaml, nx.json, ...), refreshes all
//    facts. Packages that list a changed workspace package as a dependency are refreshed too.
//  - Branch samples are evidence for the base branch and pattern, not a fact the user confirms by itself: they are
//    replaced only when the pattern or the base branch changes (every task branch would otherwise void confirmation).
//  - Scan statistics (`limits`) are replaced only when some fact changed.
// The code map is rebuilt from a per-file parse cache: only files whose content hash changed are parsed again.
// `facts-confirmed.json` is never touched; the caller reports whether the facts bytes still match it.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseJson, stringifyJson, writeFileAtomic, writeJsonAtomic } from "../core/json-file.ts";
import { buildCodeMap, type MapBuildStats, type ParsedFile } from "./codemap.ts";
import { FACTS_PATH, MAP_DIR, codeMapSummary, loadParseCache, writeParseCache } from "./facts.ts";
import { DEFAULT_LIMITS, baseOf, dirOf, indexProject, isP1Path, nodeIO, type ScanIO, type ScanLimits } from "./files.ts";
import { scanProject, type Fact, type InitFacts } from "./scan.ts";

const LIST_KEYS = [
  "stacks", "packageManagers", "workspaceTools", "commands", "testFrameworks", "testLocations", "docker", "ci", "ciBranches",
  "infrastructure", "migrations", "envTemplates", "instructionFiles", "prTemplates", "sourceFolders", "notRead",
] as const;
const SINGLE_GIT = ["baseBranch", "branchPattern"] as const;

const WORKSPACE_FILES = new Set(["pnpm-workspace.yaml", "nx.json", "turbo.json", "lerna.json", "rush.json"]);
const MANIFEST = /^(package\.json|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|tsconfig(\.[^/]*)?\.json|pyproject\.toml|setup\.cfg|setup\.py|Pipfile(\.lock)?|requirements[^/]*\.txt|uv\.lock|poetry\.lock|pdm\.lock|go\.mod|composer\.json|Gemfile|Cargo\.toml|pom\.xml|build\.gradle(\.kts)?|settings\.gradle(\.kts)?|[^/]+\.(csproj|fsproj|vbproj|sln))$/;

export interface FactChange {
  list: string;
  change: "added" | "removed" | "updated";
  label: string;
  source: string;
}

export interface RefreshReport {
  mode: "refresh" | "rebuild";
  changes: FactChange[];
  /** The bytes of facts.json differ from before. */
  factsChanged: boolean;
  map: { parsed: string[]; reused: number; removed: string[]; changed: boolean };
  /** Folders (or "all") whose facts were refreshed because a manifest or workspace file changed. */
  scope: string[] | "all" | "none";
}

export class RefreshError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

interface Options {
  io?: ScanIO;
  limits?: Partial<ScanLimits>;
}

const identity = (f: Fact<unknown>): string => `${f.source}\u0000${stringifyJson(f.value)}`;
const label = (f: Fact<unknown>): string => {
  const v = f.value as Record<string, unknown> | string | string[];
  if (typeof v === "string") return v;
  if (v && !Array.isArray(v) && typeof v["command"] === "string") return `${String(v["kind"])} command ${v["command"]}`;
  if (v && !Array.isArray(v) && typeof v["label"] === "string") return v["label"];
  return JSON.stringify(v);
};
const sameJson = (a: unknown, b: unknown): boolean => stringifyJson(a) === stringifyJson(b);

function readOldFacts(root: string): InitFacts {
  const p = join(root, FACTS_PATH);
  if (!existsSync(p)) throw new RefreshError("init.no-facts", `${FACTS_PATH} not found: run \`smsai init --scan\` first`);
  let v: unknown;
  try {
    v = parseJson(readFileSync(p, "utf8"), FACTS_PATH);
  } catch (e) {
    throw new RefreshError("init.facts-unreadable", `${FACTS_PATH} cannot be read: ${(e as Error).message}; \`smsai init --rebuild\` replaces it`);
  }
  if (v === null || typeof v !== "object" || Array.isArray(v)) throw new RefreshError("init.facts-unreadable", `${FACTS_PATH} is not a JSON object; \`smsai init --rebuild\` replaces it`);
  return v as InitFacts;
}

function listOf(f: InitFacts, key: string): Array<Fact<unknown>> {
  const v = (f as unknown as Record<string, unknown>)[key];
  return Array.isArray(v) ? (v as Array<Fact<unknown>>) : [];
}

/** Folders of packages (npm) that depend on a package in `changed`, transitively; read from the package.json files. */
function dependents(root: string, io: ScanIO, limits: ScanLimits, pkgDirs: string[], changed: Set<string>): Set<string> {
  const info: Array<{ dir: string; name: string | null; deps: Set<string> }> = [];
  for (const dir of pkgDirs) {
    try {
      const text = io.readText(join(root, dir, "package.json"), limits.maxFileBytes);
      const pkg = text === null ? null : (parseJson(text, `${dir}/package.json`) as Record<string, unknown>);
      if (!pkg || typeof pkg !== "object") continue;
      const deps = new Set<string>();
      for (const k of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
        const d = pkg[k];
        if (d && typeof d === "object" && !Array.isArray(d)) for (const n of Object.keys(d)) deps.add(n);
      }
      info.push({ dir, name: typeof pkg["name"] === "string" ? pkg["name"] : null, deps });
    } catch {
      // unreadable manifests are already in notRead
    }
  }
  const out = new Set(changed);
  for (let grew = true; grew; ) {
    grew = false;
    const names = new Set(info.filter((i) => out.has(i.dir) && i.name).map((i) => i.name!));
    for (const i of info) if (!out.has(i.dir) && [...i.deps].some((d) => names.has(d))) (out.add(i.dir), (grew = true));
  }
  return out;
}

export function rebuildInit(root: string, opts: Options = {}): { facts: InitFacts; report: RefreshReport } {
  return run(root, opts, "rebuild");
}

export function refreshInit(root: string, opts: Options = {}): { facts: InitFacts; report: RefreshReport } {
  return run(root, opts, "refresh");
}

function run(root: string, opts: Options, mode: "refresh" | "rebuild"): { facts: InitFacts; report: RefreshReport } {
  const io = opts.io ?? nodeIO;
  const limits: ScanLimits = { ...DEFAULT_LIMITS, ...opts.limits };
  let old: InitFacts | null = null;
  if (mode === "refresh") old = readOldFacts(root);
  else if (existsSync(join(root, FACTS_PATH))) {
    try {
      old = parseJson(readFileSync(join(root, FACTS_PATH), "utf8"), FACTS_PATH) as InitFacts;
    } catch {
      old = null; // a damaged file is replaced; nothing to compare
    }
  }

  const index = indexProject(root, io, limits);
  const fresh = scanProject({ root, io, limits, index });
  const cache = mode === "refresh" ? loadParseCache(root) : new Map<string, ParsedFile>();
  const stats: MapBuildStats = { parsed: [], reused: 0, removed: [] };
  const map = buildCodeMap({ root, io, limits, index, cache, stats });

  let merged: InitFacts;
  let scope: RefreshReport["scope"] = "none";
  const changes: FactChange[] = [];
  if (mode === "rebuild" || !old) {
    merged = fresh;
    if (old) diffAll(old, fresh, changes);
  } else {
    const r = merge(root, io, limits, old, fresh, new Set(index.files), map.packages.filter((p) => p.kind === "npm").map((p) => p.dir), changes);
    merged = r.facts;
    scope = r.scope;
  }

  const oldText = old ? stringifyJson(old) : null;
  const factsChanged = oldText !== stringifyJson(merged);
  if (factsChanged) writeJsonAtomic(join(root, FACTS_PATH), merged);

  const dir = join(root, MAP_DIR);
  const mapJson = stringifyJson(map);
  const summary = codeMapSummary(map);
  const readOr = (p: string): string | null => (existsSync(p) ? readFileSync(p, "utf8") : null);
  const mapChanged = readOr(join(dir, "map.json")) !== mapJson || readOr(join(dir, "summary.md")) !== summary;
  if (mapChanged) {
    writeFileAtomic(join(dir, "map.json"), mapJson);
    writeFileAtomic(join(dir, "summary.md"), summary);
  }
  writeParseCache(root, cache);
  return { facts: merged, report: { mode, changes, factsChanged, map: { parsed: stats.parsed, reused: stats.reused, removed: stats.removed, changed: mapChanged }, scope } };
}

/** Everything that differs between two fact sets, for the rebuild report (what the rebuild discards or adds). */
function diffAll(old: InitFacts, fresh: InitFacts, out: FactChange[]): void {
  for (const key of LIST_KEYS) {
    const o = new Map(listOf(old, key).map((f) => [identity(f), f]));
    const n = new Map(listOf(fresh, key).map((f) => [identity(f), f]));
    for (const [k, f] of o) if (!n.has(k)) out.push({ list: key, change: "removed", label: label(f), source: f.source });
    for (const [k, f] of n) {
      const was = o.get(k);
      if (!was) out.push({ list: key, change: "added", label: label(f), source: f.source });
      else if (!sameJson(was, f)) out.push({ list: key, change: "updated", label: label(f), source: f.source });
    }
  }
  for (const key of ["baseBranch", "branchSamples", "branchPattern"] as const) {
    const a = old.git?.[key] ?? null;
    const b = fresh.git[key];
    if (!sameJson(a, b)) out.push({ list: `git.${key}`, change: a && b ? "updated" : a ? "removed" : "added", label: String((b ?? a)?.value), source: (b ?? a)!.source });
  }
}

function merge(
  root: string, io: ScanIO, limits: ScanLimits, old: InitFacts, fresh: InitFacts, files: Set<string>, npmDirs: string[], changes: FactChange[],
): { facts: InitFacts; scope: RefreshReport["scope"] } {
  // Current hash of a source file, computed the way the scan hashes (sha256 of the decoded text).
  const hashNow = new Map<string, string | null>();
  const current = (rel: string): string | null => {
    if (hashNow.has(rel)) return hashNow.get(rel)!;
    let h: string | null = null;
    if (!isP1Path(rel)) {
      try {
        const t = io.readText(join(root, rel), limits.maxFileBytes);
        if (t !== null && !t.includes("\u0000")) h = createHash("sha256").update(t).digest("hex");
      } catch {
        h = null;
      }
    }
    hashNow.set(rel, h);
    return h;
  };
  const isGit = (s: string): boolean => s.startsWith("git ");
  const oldHash = new Map<string, string>();
  for (const key of LIST_KEYS) for (const f of listOf(old, key)) if (f.hash) oldHash.set(f.source, f.hash);
  // A fact with a hash is unchanged while its source has that hash; a fact without one (the scan only listed the file,
  // for example a Dockerfile or the example file of a source folder) is unchanged while its source file still exists.
  const unchangedSource = (f: Fact<unknown>): boolean => !isGit(f.source) && (f.hash ? current(f.source) === f.hash : files.has(f.source));
  const oldSources = new Set<string>();
  for (const key of LIST_KEYS) for (const f of listOf(old, key)) oldSources.add(f.source);

  // Changed manifests and workspace files: any source whose hash moved, in the old or the new facts.
  const changedFiles = new Set<string>();
  for (const [src, h] of oldHash) if (current(src) !== h) changedFiles.add(src);
  for (const key of LIST_KEYS) for (const f of listOf(fresh, key)) if (f.hash && oldHash.get(f.source) !== f.hash) changedFiles.add(f.source);
  let all = false;
  let dirs = new Set<string>();
  for (const f of changedFiles) {
    const b = baseOf(f);
    if (WORKSPACE_FILES.has(b) || (MANIFEST.test(b) && dirOf(f) === "")) all = true;
    else if (MANIFEST.test(b)) dirs.add(dirOf(f));
  }
  if (!all && dirs.size > 0) dirs = dependents(root, io, limits, npmDirs, dirs);
  const inScope = (src: string): boolean => !isGit(src) && (all || [...dirs].some((d) => src === d || src.startsWith(`${d}/`)));

  const out = structuredClone(old) as InitFacts;
  out.schema = 1;
  for (const key of LIST_KEYS) {
    const oldList = listOf(old, key);
    const freshList = listOf(fresh, key);
    const freshById = new Map(freshList.map((f) => [identity(f), f]));
    const oldById = new Map(oldList.map((f) => [identity(f), f]));
    const result: Array<Fact<unknown>> = [];
    const used = new Set<string>();
    // Old facts, in their order: kept, replaced in place, or dropped.
    for (const f of oldList) {
      const id = identity(f);
      const stays = unchangedSource(f) && !inScope(f.source);
      if (stays) {
        result.push(f);
        used.add(id);
        continue;
      }
      const g = freshById.get(id);
      if (!g) {
        changes.push({ list: key, change: "removed", label: label(f), source: f.source });
        continue;
      }
      used.add(id);
      if (g.hash === f.hash && sameJson({ ...g, note: undefined }, { ...f, note: undefined })) result.push(f);
      else {
        result.push(g);
        changes.push({ list: key, change: "updated", label: label(g), source: g.source });
      }
    }
    // New facts from changed, new or in-scope sources, in scan order.
    for (const g of freshList) {
      const id = identity(g);
      if (used.has(id) || oldById.has(id)) continue;
      const dirty = isGit(g.source) || (g.hash ? oldHash.get(g.source) !== g.hash : !oldSources.has(g.source)) || inScope(g.source);
      if (!dirty) continue;
      result.push(g);
      used.add(id);
      changes.push({ list: key, change: "added", label: label(g), source: g.source });
    }
    (out as unknown as Record<string, unknown>)[key] = result;
  }

  // git facts
  const og = old.git ?? { baseBranch: null, branchSamples: null, branchPattern: null };
  const g = { baseBranch: og.baseBranch ?? null, branchSamples: og.branchSamples ?? null, branchPattern: og.branchPattern ?? null };
  const sameValue = (a: Fact<unknown> | null, b: Fact<unknown> | null): boolean => (a === null || b === null ? a === b : sameJson(a.value, b.value));
  let gitMoved = false;
  for (const k of SINGLE_GIT) {
    const b = fresh.git[k];
    if (!sameValue(g[k], b)) {
      changes.push({ list: `git.${k}`, change: g[k] && b ? "updated" : g[k] ? "removed" : "added", label: String((b ?? g[k])?.value), source: (b ?? g[k])!.source });
      g[k] = b;
      gitMoved = true;
    }
  }
  if (gitMoved || g.branchSamples === null) {
    if (!sameValue(g.branchSamples, fresh.git.branchSamples)) {
      changes.push({ list: "git.branchSamples", change: g.branchSamples && fresh.git.branchSamples ? "updated" : g.branchSamples ? "removed" : "added", label: (fresh.git.branchSamples?.value ?? []).join(", "), source: "git for-each-ref refs/heads refs/remotes" });
      g.branchSamples = fresh.git.branchSamples;
    }
  }
  // A facts file from before the pattern existed gets the key only when a pattern is found, so an upgrade alone voids nothing.
  out.git = g.branchPattern === null && !("branchPattern" in og) ? ({ baseBranch: g.baseBranch, branchSamples: g.branchSamples } as InitFacts["git"]) : g;

  // rootSource: one fact, same rule as the lists.
  const rs = old.rootSource ?? null;
  if (!(rs && unchangedSource(rs) && !inScope(rs.source)) && !sameJson(rs, fresh.rootSource)) {
    changes.push({ list: "rootSource", change: rs && fresh.rootSource ? "updated" : rs ? "removed" : "added", label: String((fresh.rootSource ?? rs)?.value), source: (fresh.rootSource ?? rs)!.source });
    out.rootSource = fresh.rootSource;
  } else out.rootSource = rs;

  if (changes.length > 0 || !old.limits) out.limits = fresh.limits;
  const scope: RefreshReport["scope"] = all ? "all" : dirs.size > 0 ? [...dirs].sort() : "none";
  return { facts: out, scope };
}
