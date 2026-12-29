// The approval view (plan section 3 "Approvals"): extracted by the runner without a model, so the user approves
// the document and not a summary of it. Views are recorded so a later approval can check "shown first".
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readJson, writeFileAtomic, writeJsonAtomic } from "../core/json-file.ts";
import { parseDocument } from "../docs/frontmatter.ts";

export interface Marker {
  line: number;
  marker: string;
  text: string;
}

export interface DiffLine {
  op: "+" | "-";
  /** 1-based line in the new body for "+", in the old body for "-". */
  line: number;
  text: string;
}

export interface AssumptionView {
  id: string;
  text: string;
  affects: string;
  confirm: string;
  /** What the document declares: open, confirmed (with evidence) or answered (with a question). The runner re-checks these when a stage starts. */
  status: string;
  evidence?: string;
  question?: string;
  ref?: string;
  hash?: string;
  /** The user accepted this assumption at its current hash (`smsai approve assumption`); the stages built on it may start. */
  accepted?: boolean;
}

/** How a caller names and hashes assumptions (the runner owns the hash, `assumptionHash` in src/run/gating.ts). */
export interface AssumptionNaming {
  /** Project-relative path of the document. */
  relPath: string;
  hash(a: { id: string; text?: string; affects?: string; confirm?: string }): string;
  /** Whether the user already accepted the assumption at this hash, so the view does not show it as still waiting. */
  accepted?(ref: string, hash: string): boolean;
}

/** R61: a "<Name> <version>" claim in the body that no lockfile, manifest or linked documentation backs. Shown as an assumption; not accept-able, the author must source it or declare it. */
export interface VersionClaim {
  line: number;
  name: string;
  version: string;
  text: string;
}

export interface ApprovalView {
  path: string;
  id: string | null;
  title: string | null;
  bodyHash: string;
  headings: { level: number; text: string; line: number }[];
  /** Requirement, criterion, feature, document and question ids found in the body, sorted. */
  ids: string[];
  inScope: string[];
  outOfScope: string[];
  decisions: string[];
  risks: string[];
  openQuestions: string[];
  markers: Marker[];
  /** The `assumptions` of the front matter (R61). `ref` and `hash` are set when the caller says how to name and hash them; the user accepts one with `smsai approve assumption <ref> --hash <hash>`. */
  assumptions: AssumptionView[];
  /** Version claims in the body with no lockfile, manifest or documentation source (R61). */
  versionClaims: VersionClaim[];
  /** Null when no earlier version was given; `truncated` when the documents were too large to diff. */
  diff: { changes: DiffLine[]; truncated: boolean } | null;
}

const ID_RE = /\b(?:BR-[A-Z][A-Z0-9]*-\d{3,}(?:\.AC\d+)?|FEAT-\d+|Q-\d{3,}|(?:BRD|TDD|LLD|TS|IMPL|QA|SEC|BUG)-\d{6})\b/g;
const MARKER_RE = /\[ASSUMPTION\]|\[UNKNOWN\]|⚠\s*To confirm/gi;
// A capitalised name followed by a version: "React 19", "Express v5.1", "PostgreSQL 16.2". Words that are not products are skipped.
const VERSION_RE = /\b([A-Z][A-Za-z0-9.+#-]*)\s+v?(\d+(?:\.\d+){0,2})\b/g;
const NOT_A_PRODUCT = /^(?:section|step|phase|round|page|table|figure|line|lines|day|days|week|weeks|task|tasks|option|level|tier|item|part|chapter|row|rule|rules|version|release|stage|case|test|tests|item|point|criterion|criteria|question|release|sprint|milestone|annex|appendix|top|max|min|up|about|over|under|at|of|in|on|for|to|and|or|the|a|an)$/i;
const SOURCE_FILES = ["package.json", "package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "pnpm-lock.yaml", "requirements.txt", "poetry.lock", "Pipfile.lock", "pyproject.toml", "composer.json", "composer.lock", "go.mod", "go.sum", "Cargo.toml", "Cargo.lock", "Gemfile.lock", "pom.xml", "build.gradle"];

/** Version claims of `lines` that neither a project lockfile/manifest naming the product and version, nor a link on the same line, supports. */
function unsourcedVersionClaims(lines: Line[], projectDir: string | undefined): VersionClaim[] {
  const sources = (projectDir ? SOURCE_FILES : []).flatMap((f) => {
    try {
      return [readFileSync(join(projectDir!, f), "utf8").toLowerCase()];
    } catch {
      return [];
    }
  });
  const seen = new Set<string>();
  const out: VersionClaim[] = [];
  lines.forEach(({ text, fenced }, i) => {
    if (fenced || /^\s*#{1,6}\s/.test(text) || /https?:\/\//i.test(text)) return;
    for (const m of text.matchAll(VERSION_RE)) {
      const name = m[1]!;
      const version = m[2]!;
      if (NOT_A_PRODUCT.test(name) || /^(?:BR|FEAT|Q|BRD|TDD|LLD|TS|IMPL|QA|SEC|BUG|AC|R|D|M)-?$/.test(name)) continue;
      const lower = name.toLowerCase();
      const major = version.split(".")[0]!;
      const backed = sources.some((src) => src.split("\n").some((l) => l.includes(lower) && new RegExp(`(?:^|[^\\d])${major}(?:[^\\d]|$)`).test(l.slice(l.indexOf(lower) + lower.length))));
      const key = `${lower} ${version}`;
      if (backed || seen.has(key)) continue;
      seen.add(key);
      out.push({ line: i + 1, name, version, text: text.trim() });
    }
  });
  return out;
}

const MAX_DIFF_CELLS = 25_000_000;

interface Line {
  text: string;
  /** Inside a fenced code block. */
  fenced: boolean;
}

function linesOf(body: string): Line[] {
  let fenced = false;
  return body.split(/\r?\n/).map((text) => {
    const isFence = /^\s*(```|~~~)/.test(text);
    const line = { text, fenced: fenced || isFence };
    if (isFence) fenced = !fenced;
    return line;
  });
}

/** Items (list items, table rows, or text lines) under the first heading matching `title`, up to the next heading of the same or higher level. */
function sectionItems(lines: Line[], title: RegExp): string[] {
  const items: string[] = [];
  let level = 0;
  for (const { text, fenced } of lines) {
    const h = !fenced ? /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(text) : null;
    if (h) {
      if (level && h[1]!.length <= level) level = 0;
      if (!level && title.test(h[2]!)) level = h[1]!.length;
      continue;
    }
    if (!level) continue;
    const t = text.trim();
    if (!t || /^\|[\s:|-]+\|?$/.test(t)) continue;
    items.push(t.replace(/^(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, ""));
  }
  return items;
}

function lineDiff(a: string[], b: string[]): { changes: DiffLine[]; truncated: boolean } {
  let lo = 0;
  while (lo < a.length && lo < b.length && a[lo] === b[lo]) lo++;
  let hiA = a.length;
  let hiB = b.length;
  while (hiA > lo && hiB > lo && a[hiA - 1] === b[hiB - 1]) {
    hiA--;
    hiB--;
  }
  const x = a.slice(lo, hiA);
  const y = b.slice(lo, hiB);
  if (x.length * y.length > MAX_DIFF_CELLS) return { changes: [], truncated: true };
  const w = y.length + 1;
  const t = new Uint32Array((x.length + 1) * w);
  for (let i = x.length - 1; i >= 0; i--)
    for (let j = y.length - 1; j >= 0; j--)
      t[i * w + j] = x[i] === y[j] ? t[(i + 1) * w + j + 1]! + 1 : Math.max(t[(i + 1) * w + j]!, t[i * w + j + 1]!);
  const changes: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) {
      i++;
      j++;
    } else if (i < x.length && (j === y.length || t[(i + 1) * w + j]! >= t[i * w + j + 1]!)) {
      changes.push({ op: "-", line: lo + i + 1, text: x[i]! });
      i++;
    } else {
      changes.push({ op: "+", line: lo + j + 1, text: y[j]! });
      j++;
    }
  }
  return { changes, truncated: false };
}

/** Build the view of one document. `lastShownBody` is the body of the version last shown to the user, if any. */
export function approvalView(docPath: string, lastShownBody?: string, naming?: AssumptionNaming, projectDir?: string): ApprovalView {
  const doc = parseDocument(readFileSync(docPath, "utf8"), docPath);
  const lines = linesOf(doc.body);
  const headings: ApprovalView["headings"] = [];
  const markers: Marker[] = [];
  const ids = new Set<string>();
  lines.forEach(({ text, fenced }, i) => {
    const h = !fenced ? /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(text) : null;
    if (h) headings.push({ level: h[1]!.length, text: h[2]!, line: i + 1 });
    for (const m of text.matchAll(ID_RE)) ids.add(m[0]);
    for (const m of text.matchAll(MARKER_RE)) markers.push({ line: i + 1, marker: m[0], text: text.trim() });
  });
  const assumptions: AssumptionView[] = Array.isArray(doc.meta.assumptions)
    ? (doc.meta.assumptions as Array<Record<string, unknown>>).filter((a) => a && typeof a === "object" && typeof a.id === "string").map((a) => {
        const str = (k: string): string => (typeof a[k] === "string" ? (a[k] as string) : "");
        const raw = { id: a.id as string, text: str("text"), affects: str("affects"), confirm: str("confirm") };
        return {
          ...raw, status: str("status") || "open",
          ...(str("evidence") ? { evidence: str("evidence") } : {}), ...(str("question") ? { question: str("question") } : {}),
          ...(naming ? { ref: `${naming.relPath}#${raw.id}`, hash: naming.hash(raw) } : {}),
          ...(naming?.accepted?.(`${naming.relPath}#${raw.id}`, naming.hash(raw)) ? { accepted: true } : {}),
        };
      })
    : [];
  return {
    path: docPath,
    id: typeof doc.meta.id === "string" ? doc.meta.id : null,
    title: typeof doc.meta.title === "string" ? doc.meta.title : null,
    bodyHash: doc.bodyHash,
    headings,
    ids: [...ids].sort(),
    inScope: sectionItems(lines, /^in[\s-]scope\b/i),
    outOfScope: sectionItems(lines, /^out[\s-]of[\s-]scope\b/i),
    decisions: sectionItems(lines, /\bdecisions?\b/i),
    risks: sectionItems(lines, /\brisks?\b/i),
    openQuestions: sectionItems(lines, /\bopen questions?\b/i),
    markers,
    assumptions,
    versionClaims: unsourcedVersionClaims(lines, projectDir),
    diff: lastShownBody === undefined ? null : lineDiff(lastShownBody.split(/\r?\n/), doc.body.split(/\r?\n/)),
  };
}

/** Plain-text rendering, printed unchanged by the Lead. */
export function renderApprovalView(v: ApprovalView): string {
  const out: string[] = [`Approval view: ${v.id ?? v.path}`, `Path: ${v.path}`, `Title: ${v.title ?? "(none)"}`, `Body hash (sha256): ${v.bodyHash}`, ""];
  const list = (name: string, items: string[]): void => {
    out.push(`${name}:`);
    out.push(...(items.length ? items.map((i) => `  - ${i}`) : ["  (none found)"]), "");
  };
  list("Headings", v.headings.map((h) => `${"  ".repeat(h.level - 1)}${h.text} (line ${h.line})`));
  list("Ids", v.ids);
  list("In scope", v.inScope);
  list("Out of scope", v.outOfScope);
  list("Decisions", v.decisions);
  list("Risks", v.risks);
  list("Open questions", v.openQuestions);
  list("Markers to check (assumptions, unknowns, to confirm)", v.markers.map((m) => `line ${m.line}: ${m.text}`));
  out.push("Assumptions (R61: an assumption nobody confirmed, answered or accepted blocks the stages that build on this document):");
  if (v.assumptions.length === 0) out.push("  (none declared)");
  for (const c of v.versionClaims) out.push(`  - [undeclared] line ${c.line}: version claim "${c.name} ${c.version}" has no lockfile or documentation source, so it is an assumption: ${c.text}`);
  for (const a of v.assumptions) {
    // An accepted assumption says so and offers no accept line (smoke 2026-12-24-js-075834: QA read "declared open" after
    // the user had accepted it, and blocked the run asking for the same acceptance again).
    out.push(`  - ${a.id} [${a.accepted ? "accepted by the user" : `declared ${a.status}`}${a.evidence ? `: ${a.evidence}` : ""}${a.question ? `: ${a.question}` : ""}]: ${a.text}`);
    if (a.affects) out.push(`      affects: ${a.affects}`);
    if (a.confirm) out.push(`      to confirm: ${a.confirm}`);
    if (a.ref && a.hash && !a.accepted) out.push(`      accept: smsai approve assumption ${a.ref} --hash ${a.hash}`);
  }
  out.push("");
  if (v.diff === null) out.push("Changes since the last version shown: none shown before.");
  else if (v.diff.truncated) out.push("Changes since the last version shown: too large to diff; read the whole document.");
  else list("Changes since the last version shown", v.diff.changes.map((c) => `${c.op} ${c.line}: ${c.text}`));
  return out.join("\n") + "\n";
}

// ---- record of views ------------------------------------------------------------------------------------------

export const VIEWS_FILE = "views.json";
const SNAPSHOT_DIR = "views";

export interface ViewRecord {
  doc: string;
  hash: string;
  at: string;
}

function readViews(smsaiDir: string): ViewRecord[] {
  const file = join(smsaiDir, VIEWS_FILE);
  if (!existsSync(file)) return [];
  const raw = readJson(file) as { views?: ViewRecord[] };
  return Array.isArray(raw.views) ? raw.views : [];
}

/**
 * Record that a view was printed: doc id, body hash and time, plus a copy of the body so the next view can diff
 * against it. Not locked here: call with the runner's lock held (the views file is a read-modify-write).
 */
export function recordView(smsaiDir: string, view: ApprovalView, at: string = new Date().toISOString()): ViewRecord {
  if (!view.id) throw new Error(`${view.path} has no id in its front matter; cannot record the view`);
  const rec: ViewRecord = { doc: view.id, hash: view.bodyHash, at };
  writeJsonAtomic(join(smsaiDir, VIEWS_FILE), { schema: 1, views: [...readViews(smsaiDir), rec] });
  const snap = join(smsaiDir, SNAPSHOT_DIR);
  mkdirSync(snap, { recursive: true });
  const body = parseDocument(readFileSync(view.path, "utf8"), view.path).body;
  writeFileAtomic(join(snap, `${view.bodyHash}.md`), body);
  return rec;
}

/** True if the runner printed the view of this document at exactly this hash. Enforcement belongs to the approve command. */
export function wasShown(smsaiDir: string, docId: string, hash: string): boolean {
  return readViews(smsaiDir).some((v) => v.doc === docId && v.hash === hash);
}

/** Body of the version of `docId` most recently shown, for `approvalView(path, lastShownBody)`. */
export function lastShownBody(smsaiDir: string, docId: string): string | undefined {
  const last = readViews(smsaiDir).filter((v) => v.doc === docId).at(-1);
  if (!last) return undefined;
  const file = join(smsaiDir, SNAPSHOT_DIR, `${last.hash}.md`);
  return existsSync(file) ? readFileSync(file, "utf8") : undefined;
}
