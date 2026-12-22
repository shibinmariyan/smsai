// `smsai init` step 2: a best-effort import map of JS/TS and Python files, built without a model.
// Records where each entry came from and what it could not resolve. Skips P1, vendored, generated and
// cache paths (they are not in the index). Not a compiler: agents check a claim against the source.
import { parseJson } from "../core/json-file.ts";
import { parseToml, type TomlTable } from "../toml/toml.ts";
import {
  DEFAULT_LIMITS, GuardedReader, baseOf, dirOf, indexProject, isTestFile, nodeIO,
  type ProjectIndex, type ScanIO, type ScanLimits,
} from "./files.ts";

export interface MapModule {
  path: string;
  language: "js" | "ts" | "py";
  /** Where the entry came from: the file itself. */
  source: string;
}
export interface MapEdge {
  from: string;
  to: string;
  kind: "import" | "require" | "export-from" | "dynamic";
  specifier: string;
  /** 1-based line in `from` where the import is written. */
  line: number;
}
export interface MapEntryPoint {
  path: string;
  kind: "package.json main" | "package.json bin" | "package.json module" | "package.json exports" | "python __main__" | "python main guard" | "pyproject script";
  source: string;
  /** Set when the declared path is build output and the entry is the matching source file (a guess). */
  note?: string;
}
export interface MapUnresolved {
  from: string;
  line: number;
  specifier: string | null;
  reason: string;
}
export interface CodeMap {
  schema: 1;
  modules: MapModule[];
  edges: MapEdge[];
  externals: Array<{ name: string; count: number }>;
  entryPoints: MapEntryPoint[];
  /** Entry points named in a manifest whose file is not in the source tree (for example a build output). */
  entryPointsNotFound: Array<{ value: string; kind: string; source: string }>;
  mostDependedOn: Array<{ path: string; dependents: number }>;
  cycles: string[][];
  testLocations: Array<{ path: string; source: string }>;
  unresolved: MapUnresolved[];
  packages: Array<{ dir: string; kind: "npm" | "python"; name?: string; source: string }>;
  limits: {
    sourceFilesFound: number;
    modulesMapped: number;
    filesSkipped: Array<{ path: string; reason: string }>;
    truncated: string[];
  };
}

export interface MapOptions {
  root: string;
  io?: ScanIO;
  limits?: Partial<ScanLimits>;
  index?: ProjectIndex;
  /** Output caps. */
  maxEdges?: number;
  maxUnresolved?: number;
  /**
   * Per-file parse results keyed by path, used and updated in place. A file whose content hash matches its entry is not
   * parsed again (refresh, plan section 7); entries of files no longer mapped are removed. Imports are resolved on every
   * build because a new or removed file can change how an unchanged file's imports resolve.
   */
  cache?: Map<string, ParsedFile>;
  /** Filled in when given: what was parsed again and what came from the cache. */
  stats?: MapBuildStats;
}

export interface ParsedFile {
  hash: string;
  imports: RawImport[];
  entry: "python __main__" | "python main guard" | null;
}
export interface MapBuildStats {
  parsed: string[];
  reused: number;
  removed: string[];
}

const JS_EXT = /\.(?:[cm]?[jt]sx?)$/;
const JS_RESOLVE_EXT = [".ts", ".tsx", ".js", ".jsx", ".mts", ".cts", ".mjs", ".cjs", ".json"];
const MAX_FILE_BYTES = 256 * 1024;

function langOf(path: string): MapModule["language"] | null {
  if (path.endsWith(".py")) return "py";
  if (path.endsWith(".d.ts") || path.endsWith(".d.mts") || path.endsWith(".d.cts")) return null;
  if (/\.[cm]?tsx?$/.test(path)) return "ts";
  if (JS_EXT.test(path)) return "js";
  return null;
}

export interface RawImport {
  specifier: string | null;
  kind: MapEdge["kind"];
  line: number;
  /** Python: number of leading dots. */
  level?: number;
  /** Python: `from x import a, b` names, which may themselves be modules. */
  names?: string[];
}

export function buildCodeMap(opts: MapOptions): CodeMap {
  const io = opts.io ?? nodeIO;
  const limits: ScanLimits = { ...DEFAULT_LIMITS, ...opts.limits };
  const maxEdges = opts.maxEdges ?? 20000;
  const maxUnresolved = opts.maxUnresolved ?? 500;
  const index = opts.index ?? indexProject(opts.root, io, limits);
  const reader = new GuardedReader(opts.root, io, limits);
  const fileSet = new Set(index.files);
  const truncated: string[] = [];
  if (index.truncated) truncated.push(`file index stopped at ${limits.maxIndexFiles} files`);

  let sources = index.files.filter((f) => langOf(f) !== null);
  const sourceFilesFound = sources.length;
  if (sources.length > limits.maxSourceFiles) {
    sources = sources.slice(0, limits.maxSourceFiles);
    truncated.push(`only the first ${limits.maxSourceFiles} of ${sourceFilesFound} source files were read`);
  }

  const pyRoots = pythonRoots(index.files);
  const modules: MapModule[] = [];
  const edges: MapEdge[] = [];
  const unresolved: MapUnresolved[] = [];
  const externals = new Map<string, number>();
  const filesSkipped: Array<{ path: string; reason: string }> = [];
  const entryPoints: MapEntryPoint[] = [];
  let edgesDropped = 0;
  let unresolvedDropped = 0;

  const pushUnresolved = (u: MapUnresolved): void => {
    if (unresolved.length < maxUnresolved) unresolved.push(u);
    else unresolvedDropped++;
  };

  for (const path of sources) {
    const language = langOf(path)!;
    const r = reader.read(path, MAX_FILE_BYTES);
    if (!r.ok) {
      filesSkipped.push({ path, reason: r.reason });
      continue;
    }
    modules.push({ path, language, source: path });
    let parsed = opts.cache?.get(path);
    if (parsed && parsed.hash === r.hash) {
      if (opts.stats) opts.stats.reused++;
    } else {
      const entry: ParsedFile["entry"] =
        language === "py" && /^if\s+__name__\s*==\s*["']__main__["']\s*:/m.test(r.text) ? (baseOf(path) === "__main__.py" ? "python __main__" : "python main guard")
          : language === "py" && baseOf(path) === "__main__.py" ? "python __main__" : null;
      parsed = { hash: r.hash, imports: language === "py" ? pyImports(r.text) : jsImports(r.text), entry };
      opts.cache?.set(path, parsed);
      opts.stats?.parsed.push(path);
    }
    const imports = parsed.imports;
    if (parsed.entry) entryPoints.push({ path, kind: parsed.entry, source: path });
    for (const imp of imports) {
      if (imp.specifier === null) {
        pushUnresolved({ from: path, line: imp.line, specifier: null, reason: "dynamic import with a computed specifier" });
        continue;
      }
      const targets = language === "py" ? resolvePy(path, imp, fileSet, pyRoots) : resolveJs(path, imp.specifier, fileSet);
      if (targets.kind === "internal") {
        for (const to of targets.paths) {
          if (to === path) continue;
          if (edges.length < maxEdges) edges.push({ from: path, to, kind: imp.kind, specifier: specifierText(imp), line: imp.line });
          else edgesDropped++;
        }
      } else if (targets.kind === "external") {
        externals.set(targets.name, (externals.get(targets.name) ?? 0) + 1);
      } else {
        pushUnresolved({ from: path, line: imp.line, specifier: specifierText(imp), reason: targets.reason });
      }
    }
  }
  if (opts.cache) {
    const mappedNow = new Set(modules.map((m) => m.path));
    for (const k of [...opts.cache.keys()]) if (!mappedNow.has(k)) (opts.cache.delete(k), opts.stats?.removed.push(k));
  }
  if (edgesDropped > 0) truncated.push(`${edgesDropped} edges not listed (limit ${maxEdges})`);
  if (unresolvedDropped > 0) truncated.push(`${unresolvedDropped} unresolved imports not listed (limit ${maxUnresolved})`);
  if (reader.budgetExhausted) truncated.push("read budget used up; later files were skipped");

  // ---- packages and entry points from manifests ----
  const packages: CodeMap["packages"] = [];
  const entryPointsNotFound: CodeMap["entryPointsNotFound"] = [];
  for (const pj of index.files.filter((f) => baseOf(f) === "package.json" && f.split("/").length <= 5).slice(0, 30)) {
    const r = reader.read(pj);
    if (!r.ok) continue;
    let pkg: Record<string, unknown>;
    try {
      const v = parseJson(r.text, pj);
      if (v === null || typeof v !== "object" || Array.isArray(v)) continue;
      pkg = v as Record<string, unknown>;
    } catch {
      continue;
    }
    const dir = dirOf(pj);
    const entry: CodeMap["packages"][number] = { dir, kind: "npm", source: pj };
    if (typeof pkg["name"] === "string") entry.name = pkg["name"];
    packages.push(entry);
    const declared: Array<[string, MapEntryPoint["kind"]]> = [];
    if (typeof pkg["main"] === "string") declared.push([pkg["main"], "package.json main"]);
    if (typeof pkg["module"] === "string") declared.push([pkg["module"], "package.json module"]);
    const bin = pkg["bin"];
    if (typeof bin === "string") declared.push([bin, "package.json bin"]);
    else if (bin && typeof bin === "object") for (const v of Object.values(bin)) if (typeof v === "string") declared.push([v, "package.json bin"]);
    for (const leaf of stringLeaves(pkg["exports"]).slice(0, 20)) declared.push([leaf, "package.json exports"]);
    for (const [value, kind] of declared) {
      const found = findEntry(dir, value, fileSet);
      if (found) {
        if (!entryPoints.some((e) => e.path === found && e.kind === kind)) {
          const ep: MapEntryPoint = { path: found, kind, source: pj };
          if (normalizePath(`${dir}/${value}`) !== found) ep.note = `declared as ${value}; matched to the source file`;
          entryPoints.push(ep);
        }
      } else entryPointsNotFound.push({ value, kind, source: pj });
    }
  }
  const initDirs = new Set(index.files.filter((x) => baseOf(x) === "__init__.py").map(dirOf));
  for (const d of [...initDirs].sort()) {
    // Python packages: a folder with __init__.py whose parent is not itself a package.
    if (d !== "" && !initDirs.has(dirOf(d))) packages.push({ dir: d, kind: "python", source: `${d}/__init__.py` });
  }
  if (fileSet.has("pyproject.toml")) {
    const r = reader.read("pyproject.toml");
    if (r.ok) {
      try {
        const t = parseToml(r.text, "pyproject.toml");
        const scripts: Array<[string, string]> = [];
        const project = t["project"] as TomlTable | undefined;
        const poetry = (t["tool"] as TomlTable | undefined)?.["poetry"] as TomlTable | undefined;
        for (const table of [project?.["scripts"], poetry?.["scripts"]]) {
          if (table && typeof table === "object" && !Array.isArray(table)) for (const [n, v] of Object.entries(table)) if (typeof v === "string") scripts.push([n, v]);
        }
        const pname = project?.["name"];
        if (typeof pname === "string") packages.push({ dir: "", kind: "python", name: pname, source: "pyproject.toml" });
        for (const [, target] of scripts) {
          const mod = target.split(":")[0]!.trim();
          const hit = pythonModulePath(mod.split("."), fileSet, pyRoots);
          if (hit) entryPoints.push({ path: hit, kind: "pyproject script", source: "pyproject.toml" });
          else entryPointsNotFound.push({ value: target, kind: "pyproject script", source: "pyproject.toml" });
        }
      } catch {
        // present, not read: the scan records it; the map just skips it
      }
    }
  }

  // ---- graph measures ----
  const mapped = new Set(modules.map((m) => m.path));
  const fanIn = new Map<string, Set<string>>();
  const adj = new Map<string, Set<string>>();
  for (const e of edges) {
    if (!mapped.has(e.to)) continue;
    (fanIn.get(e.to) ?? fanIn.set(e.to, new Set()).get(e.to)!).add(e.from);
    (adj.get(e.from) ?? adj.set(e.from, new Set()).get(e.from)!).add(e.to);
  }
  const mostDependedOn = [...fanIn]
    .map(([path, from]) => ({ path, dependents: from.size }))
    .sort((a, b) => b.dependents - a.dependents || (a.path < b.path ? -1 : 1))
    .slice(0, 15);
  const cycles = findCycles(adj).slice(0, 25);

  const testDirs = new Map<string, string>();
  for (const f of index.files) {
    if (!isTestFile(f)) continue;
    const d = dirOf(f) || ".";
    if (!testDirs.has(d)) testDirs.set(d, f);
  }

  const key = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  return {
    schema: 1,
    modules: modules.sort((a, b) => key(a.path, b.path)),
    edges: edges.sort((a, b) => key(a.from, b.from) || a.line - b.line || key(a.to, b.to)),
    externals: [...externals].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || key(a.name, b.name)).slice(0, 100),
    entryPoints: entryPoints.sort((a, b) => key(a.path, b.path) || key(a.kind, b.kind)),
    entryPointsNotFound: entryPointsNotFound.sort((a, b) => key(a.value, b.value)),
    mostDependedOn,
    cycles,
    testLocations: [...testDirs].map(([path, source]) => ({ path, source })).sort((a, b) => key(a.path, b.path)).slice(0, 60),
    unresolved: unresolved.sort((a, b) => key(a.from, b.from) || a.line - b.line),
    packages: packages.sort((a, b) => key(a.dir, b.dir) || key(a.kind, b.kind)),
    limits: { sourceFilesFound, modulesMapped: modules.length, filesSkipped: filesSkipped.slice(0, 100), truncated },
  };
}

const specifierText = (imp: RawImport): string => `${".".repeat(imp.level ?? 0)}${imp.specifier ?? ""}`;

// ---- JS / TS ----

/** Replace comments with spaces (keeping offsets and newlines) so imports in comments are not matched. */
export function blankJsComments(src: string): string {
  const out = src.split("");
  let i = 0;
  let state: "code" | "'" | '"' | "`" = "code";
  while (i < src.length) {
    const c = src[i]!;
    const n = src[i + 1];
    if (state === "code") {
      if (c === "/" && n === "/") {
        while (i < src.length && src[i] !== "\n") out[i++] = " ";
        continue;
      }
      if (c === "/" && n === "*") {
        while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) {
          if (src[i] !== "\n") out[i] = " ";
          i++;
        }
        if (i < src.length) {
          out[i] = " ";
          out[i + 1] = " ";
          i += 2;
        }
        continue;
      }
      if (c === "'" || c === '"' || c === "`") state = c;
    } else if (c === "\\") {
      i += 2;
      continue;
    } else if (c === state) state = "code";
    else if (c === "\n" && state !== "`") state = "code"; // an unterminated quote ends at the line end
    i++;
  }
  return out.join("");
}

const lineAt = (text: string, offset: number): number => {
  let n = 1;
  for (let i = 0; i < offset; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
};

export function jsImports(raw: string): RawImport[] {
  const text = blankJsComments(raw);
  const out: RawImport[] = [];
  const seen = new Set<string>();
  const push = (m: RegExpExecArray, specifier: string | null, kind: MapEdge["kind"], at = m.index): void => {
    const id = `${at}:${kind}`;
    if (seen.has(id)) return;
    seen.add(id);
    out.push({ specifier, kind, line: lineAt(text, at) });
  };
  let m: RegExpExecArray | null;
  const rules: Array<[RegExp, MapEdge["kind"]]> = [
    [/(?<=(?:^|[;{}])[ \t]*)import\s+(?:type\s+)?(?:[\w$*{][^'";]*?\s*from\s*)?(["'])([^"'\n]+)\1/gm, "import"],
    [/(?<=(?:^|[;{}])[ \t]*)export\s+(?:type\s+)?(?:\*(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s*from\s*(["'])([^"'\n]+)\1/gm, "export-from"],
    [/(?<![\w$.])require\s*\(\s*(["'])([^"'\n]+)\1\s*\)/g, "require"],
    [/(?<![\w$.])import\s*\(\s*(["'])([^"'\n]+)\1\s*[,)]/g, "dynamic"],
  ];
  for (const [re, kind] of rules) while ((m = re.exec(text))) push(m, m[2]!, kind);
  // computed specifiers: import(x), require(x)
  const computed = /(?<![\w$.])(?:import|require)\s*\(\s*(?!["'])(?=[^)\s])/g;
  while ((m = computed.exec(text))) {
    if (!seen.has(`${m.index}:dynamic`) && !seen.has(`${m.index}:require`)) out.push({ specifier: null, kind: "dynamic", line: lineAt(text, m.index) });
  }
  return out.sort((a, b) => a.line - b.line);
}

type Resolution =
  | { kind: "internal"; paths: string[] }
  | { kind: "external"; name: string }
  | { kind: "unresolved"; reason: string };

function normalizePath(p: string): string | null {
  const out: string[] = [];
  for (const seg of p.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (out.length === 0) return null;
      out.pop();
    } else out.push(seg);
  }
  return out.join("/");
}

function resolveJs(from: string, spec: string, files: Set<string>): Resolution {
  if (spec.startsWith("./") || spec.startsWith("../") || spec === "." || spec === "..") {
    const base = normalizePath(`${dirOf(from)}/${spec}`);
    if (base === null) return { kind: "unresolved", reason: "relative path leaves the project" };
    const candidates = [base];
    const swapped = base.replace(/\.(m|c)?js$/, (_m, x: string | undefined) => `.${x ?? ""}ts`);
    if (swapped !== base) candidates.push(swapped, `${swapped}x`);
    const stem = base.replace(/\.(?:[cm]?[jt]sx?)$/, "");
    for (const c of [...candidates, ...JS_RESOLVE_EXT.map((e) => base + e), ...JS_RESOLVE_EXT.map((e) => `${base}/index${e}`), ...(stem !== base ? JS_RESOLVE_EXT.map((e) => stem + e) : [])]) {
      if (files.has(c)) return { kind: "internal", paths: [c] };
    }
    return { kind: "unresolved", reason: "relative import not found in the scanned files (missing, generated, vendored or protected)" };
  }
  if (spec.startsWith("node:")) return { kind: "external", name: spec };
  if (spec.startsWith("#")) return { kind: "unresolved", reason: "package.json imports alias not resolved" };
  if (spec.startsWith("@/") || spec.startsWith("~/") || spec.startsWith("/")) return { kind: "unresolved", reason: "alias or absolute path (tsconfig paths) not resolved" };
  const parts = spec.split("/");
  const name = spec.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]!;
  return { kind: "external", name };
}

function findEntry(dir: string, value: string, files: Set<string>): string | null {
  const rel = normalizePath(`${dir}/${value}`);
  if (rel === null) return null;
  const tries = [rel];
  // build output paths map back to sources
  const src = rel.replace(/(^|\/)(dist|build|lib|out)\//, "$1src/");
  if (src !== rel) tries.push(src);
  for (const t of tries) {
    const stem = t.replace(/\.(?:[cm]?[jt]sx?)$/, "");
    for (const c of [t, ...JS_RESOLVE_EXT.map((e) => stem + e), ...JS_RESOLVE_EXT.map((e) => `${t}/index${e}`)]) if (files.has(c)) return c;
  }
  return null;
}

function stringLeaves(v: unknown): string[] {
  if (typeof v === "string") return [v];
  if (Array.isArray(v)) return v.flatMap(stringLeaves);
  if (v && typeof v === "object") return Object.values(v).flatMap(stringLeaves);
  return [];
}

// ---- Python ----

export function pyImports(raw: string): RawImport[] {
  const out: RawImport[] = [];
  const lines = raw.split("\n");
  let tripleQuote: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i]!;
    if (tripleQuote) {
      if (line.includes(tripleQuote)) tripleQuote = null;
      continue;
    }
    const tq = /^\s*[rRbBuUfF]{0,2}("""|''')/.exec(line);
    if (tq) {
      const rest = line.slice(line.indexOf(tq[1]!) + 3);
      if (!rest.includes(tq[1]!)) tripleQuote = tq[1]!;
      continue;
    }
    line = line.replace(/\s+#.*$/, "");
    const dyn = /(?:^|[^\w.])(?:__import__|importlib\.import_module|import_module)\s*\(\s*(?:(["'])([^"']+)\1)?/.exec(line);
    if (dyn) out.push({ specifier: dyn[2] ?? null, kind: "dynamic", line: i + 1 });
    let m = /^\s*import\s+(.+)$/.exec(line);
    if (m && !/^\s*import\s*\(/.test(line)) {
      for (const part of m[1]!.split(",")) {
        const name = part.trim().split(/\s+as\s+/)[0]!.trim();
        if (/^[A-Za-z_][\w.]*$/.test(name)) out.push({ specifier: name, kind: "import", line: i + 1, level: 0 });
      }
      continue;
    }
    m = /^\s*from\s+(\.*)([A-Za-z_][\w.]*)?\s+import\s+(.*)$/.exec(line);
    if (m && (m[1] || m[2])) {
      let names = m[3]!;
      let j = i;
      if (names.includes("(") && !names.includes(")")) {
        while (j + 1 < lines.length && !names.includes(")")) names += " " + lines[++j]!.replace(/\s+#.*$/, "");
      }
      const list = names.replace(/[()\\]/g, " ").split(",").map((s) => s.trim().split(/\s+as\s+/)[0]!.trim()).filter((s) => /^[A-Za-z_]\w*$/.test(s));
      out.push({ specifier: m[2] ?? "", kind: "import", line: i + 1, level: m[1]!.length, names: list });
      i = j;
    }
  }
  return out;
}

function pythonRoots(files: string[]): string[] {
  const inits = new Set(files.filter((f) => baseOf(f) === "__init__.py").map(dirOf));
  const roots = new Set<string>([""]);
  for (const d of inits) {
    let top = d;
    while (top !== "" && inits.has(dirOf(top)) && dirOf(top) !== "") top = dirOf(top);
    // `top` is the outermost package folder; its parent is a source root
    roots.add(dirOf(top));
  }
  return [...roots].sort();
}

function pythonModulePath(parts: string[], files: Set<string>, roots: string[]): string | null {
  for (const r of roots) {
    const base = [r, ...parts].filter(Boolean).join("/");
    if (files.has(`${base}.py`)) return `${base}.py`;
    if (files.has(`${base}/__init__.py`)) return `${base}/__init__.py`;
  }
  return null;
}

function resolvePy(from: string, imp: RawImport, files: Set<string>, roots: string[]): Resolution {
  const spec = imp.specifier ?? "";
  const level = imp.level ?? 0;
  if (imp.kind === "dynamic") return { kind: "unresolved", reason: "dynamic import not followed" };
  const paths: string[] = [];
  const resolveFrom = (baseDir: string | null, modParts: string[]): string | null => {
    if (baseDir !== null) {
      const base = [baseDir, ...modParts].filter(Boolean).join("/");
      if (files.has(`${base}.py`) && modParts.length > 0) return `${base}.py`;
      if (files.has(`${base}/__init__.py`)) return `${base}/__init__.py`;
      return null;
    }
    return pythonModulePath(modParts, files, roots);
  };
  const parts = spec ? spec.split(".") : [];
  if (level > 0) {
    let dir = dirOf(from);
    for (let i = 1; i < level; i++) {
      if (dir === "") return { kind: "unresolved", reason: "relative import leaves the project" };
      dir = dirOf(dir);
    }
    const head = resolveFrom(dir, parts);
    if (head) paths.push(head);
    for (const n of imp.names ?? []) {
      const sub = resolveFrom(dir, [...parts, n]);
      if (sub && sub !== head) paths.push(sub);
    }
    return paths.length > 0 ? { kind: "internal", paths: [...new Set(paths)] } : { kind: "unresolved", reason: "relative import not found in the scanned files" };
  }
  const head = resolveFrom(null, parts);
  if (head) paths.push(head);
  for (const n of imp.names ?? []) {
    const sub = resolveFrom(null, [...parts, n]);
    if (sub && sub !== head) paths.push(sub);
  }
  if (paths.length > 0) return { kind: "internal", paths: [...new Set(paths)] };
  return { kind: "external", name: parts[0] ?? spec };
}

// ---- cycles (Tarjan, iterative) ----

export function findCycles(adj: Map<string, Set<string>>): string[][] {
  const nodes = new Set<string>(adj.keys());
  for (const s of adj.values()) for (const n of s) nodes.add(n);
  let counter = 0;
  const idx = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const result: string[][] = [];
  for (const start of [...nodes].sort()) {
    if (idx.has(start)) continue;
    const work: Array<{ v: string; it: Iterator<string> }> = [];
    const open = (v: string): void => {
      idx.set(v, counter);
      low.set(v, counter++);
      stack.push(v);
      onStack.add(v);
      work.push({ v, it: [...(adj.get(v) ?? [])].sort()[Symbol.iterator]() });
    };
    open(start);
    while (work.length > 0) {
      const top = work.at(-1)!;
      const next = top.it.next();
      if (!next.done) {
        const w = next.value;
        if (!idx.has(w)) open(w);
        else if (onStack.has(w)) low.set(top.v, Math.min(low.get(top.v)!, idx.get(w)!));
      } else {
        work.pop();
        const parent = work.at(-1);
        if (parent) low.set(parent.v, Math.min(low.get(parent.v)!, low.get(top.v)!));
        if (low.get(top.v) === idx.get(top.v)) {
          const comp: string[] = [];
          let w: string;
          do {
            w = stack.pop()!;
            onStack.delete(w);
            comp.push(w);
          } while (w !== top.v);
          if (comp.length > 1) result.push(comp.sort());
        }
      }
    }
  }
  return result.sort((a, b) => (a[0]! < b[0]! ? -1 : 1));
}
