// Writes the init scan results: `.smsai/facts.json` (draft facts) and `.smsai/map/` (summary.md and
// map.json), with the runner's safe JSON writer (keys sorted, atomic).
import { join } from "node:path";
import { writeFileAtomic, writeJsonAtomic } from "../core/json-file.ts";
import { buildCodeMap, type CodeMap } from "./codemap.ts";
import { DEFAULT_LIMITS, indexProject, nodeIO, type ScanIO, type ScanLimits } from "./files.ts";
import { scanProject, type InitFacts } from "./scan.ts";

export const FACTS_PATH = ".smsai/facts.json";
export const MAP_DIR = ".smsai/map";

export function writeFacts(root: string, facts: InitFacts): string {
  const path = join(root, FACTS_PATH);
  writeJsonAtomic(path, facts);
  return path;
}

export function writeCodeMap(root: string, map: CodeMap): { summary: string; json: string } {
  const dir = join(root, MAP_DIR);
  const json = join(dir, "map.json");
  const summary = join(dir, "summary.md");
  writeJsonAtomic(json, map);
  writeFileAtomic(summary, codeMapSummary(map));
  return { summary, json };
}

/** A short summary the Architect reads instead of opening files one by one. */
export function codeMapSummary(map: CodeMap): string {
  const L: string[] = [];
  const list = (title: string, items: string[], empty = "none found"): void => {
    L.push(`## ${title}`, "");
    if (items.length === 0) L.push(`- ${empty}`);
    else for (const i of items.slice(0, 25)) L.push(`- ${i}`);
    if (items.length > 25) L.push(`- ... ${items.length - 25} more in map.json`);
    L.push("");
  };
  L.push("# Code map (best-effort, built by the runner without a model)", "");
  L.push("Check any claim here against the source before a design depends on it.", "");
  const lang = (l: string): number => map.modules.filter((m) => m.language === l).length;
  L.push(`- Modules mapped: ${map.limits.modulesMapped} (TypeScript ${lang("ts")}, JavaScript ${lang("js")}, Python ${lang("py")}) of ${map.limits.sourceFilesFound} source files found`);
  L.push(`- Internal import edges: ${map.edges.length}; unresolved imports: ${map.unresolved.length}; import cycles: ${map.cycles.length}`);
  for (const t of map.limits.truncated) L.push(`- Limit reached: ${t}`);
  L.push("");
  list("Packages", map.packages.map((p) => `${p.dir || "."} (${p.kind}${p.name ? `, ${p.name}` : ""}) from ${p.source}`));
  list("Entry points", [
    ...map.entryPoints.map((e) => `${e.path} (${e.kind}, from ${e.source}${e.note ? `; ${e.note}` : ""})`),
    ...map.entryPointsNotFound.map((e) => `NOT FOUND in source: ${e.value} (${e.kind}, from ${e.source})`),
  ]);
  list("Most depended-on modules", map.mostDependedOn.map((m) => `${m.path}: ${m.dependents} dependents`));
  list("Import cycles", map.cycles.map((c) => c.join(" <-> ")));
  list("Test locations", map.testLocations.map((t) => `${t.path} (e.g. ${t.source})`));
  list("Most used external packages", map.externals.slice(0, 15).map((e) => `${e.name}: ${e.count}`));
  list("Unresolved imports", map.unresolved.map((u) => `${u.from}:${u.line} ${u.specifier ?? "(computed)"}: ${u.reason}`), "none");
  if (map.limits.filesSkipped.length > 0) list("Files skipped", map.limits.filesSkipped.map((s) => `${s.path}: ${s.reason}`));
  return L.join("\n");
}

export interface InitScanResult {
  facts: InitFacts;
  map: CodeMap;
  paths: { facts: string; mapSummary: string; mapJson: string };
}

/**
 * The runner's scan step: index the project once, scan facts, build the code map and write
 * `.smsai/facts.json` and `.smsai/map/`. No model, no network. Throws on write errors only.
 */
export function runInitScan(root: string, opts: { io?: ScanIO; limits?: Partial<ScanLimits> } = {}): InitScanResult {
  const io = opts.io ?? nodeIO;
  const limits: ScanLimits = { ...DEFAULT_LIMITS, ...opts.limits };
  const index = indexProject(root, io, limits);
  const facts = scanProject({ root, io, limits, index });
  const map = buildCodeMap({ root, io, limits, index });
  const f = writeFacts(root, facts);
  const m = writeCodeMap(root, map);
  return { facts, map, paths: { facts: f, mapSummary: m.summary, mapJson: m.json } };
}
