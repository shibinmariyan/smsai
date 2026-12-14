// docs/PR_DESCRIPTION.md (plan section 7, item 3): from the project's PR template or SMSAI's
// default sections; files and commits from git; "tested locally" is always left unticked.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { git, revParse } from "../git/git.ts";

export const TEMPLATE_CANDIDATES = [
  ".github/pull_request_template.md",
  ".github/PULL_REQUEST_TEMPLATE.md",
  "docs/pull_request_template.md",
  "docs/PULL_REQUEST_TEMPLATE.md",
  "pull_request_template.md",
  "PULL_REQUEST_TEMPLATE.md",
];

export interface PrDescriptionInput {
  repo: string;
  /** One imperative line, about 72 characters, about the behaviour change. */
  title: string;
  ticket?: string;
  summary: string;
  /** Type-of-change options to tick, matched by substring, e.g. ["bug fix"]. */
  typeOfChange?: readonly string[];
  howToTest: string;
  notes?: string;
  base: string;
  head?: string;
  /** Checklist items marked from evidence: item text substring (lower-case) to done. "tested locally" is ignored. */
  checklist?: Readonly<Record<string, boolean>>;
  outputPath?: string;
}

export interface PrDescriptionResult {
  path: string;
  templateUsed: string | null;
  fileCount: number;
  warnings: string[];
}

const DEFAULT_TYPES = ["Bug fix", "New feature", "Refactor", "Documentation", "Other"];
const DEFAULT_CHECKLIST = ["Tests added or updated", "No debug code left", "No secrets added", "Tested locally"];

type Key = "title" | "ticket" | "summary" | "type" | "test" | "notes" | "files" | "commits" | "checklist";

function keyFor(heading: string): Key | null {
  const h = heading.toLowerCase();
  if (/\btitle\b/.test(h)) return "title";
  if (/ticket|issue|related/.test(h)) return "ticket";
  if (/summary|description|what|overview/.test(h)) return "summary";
  if (/type of change|change type|kind of change/.test(h)) return "type";
  if (/how to test|testing|test plan|\btests?\b/.test(h)) return "test";
  if (/notes?\b.*review|reviewer|additional/.test(h)) return "notes";
  if (/file changes|files changed|files\b|changes$/.test(h)) return "files";
  if (/commits/.test(h)) return "commits";
  if (/checklist/.test(h)) return "checklist";
  return null;
}

function markBoxes(body: string, done: (item: string) => boolean): string {
  return body.replace(/^(\s*[-*] )\[[ xX]\] (.*)$/gm, (_m, pre: string, item: string) => `${pre}[${done(item) ? "x" : " "}] ${item}`);
}

export function ensureExcluded(repo: string, relPath: string): { excluded: boolean; tracked: boolean } {
  const file = git(repo, ["rev-parse", "--path-format=absolute", "--git-path", "info/exclude"]).trim();
  mkdirSync(dirname(file), { recursive: true });
  const text = existsSync(file) ? readFileSync(file, "utf8") : "";
  if (!text.split("\n").some((l) => l.trim() === `/${relPath}` || l.trim() === relPath)) {
    appendFileSync(file, `${text.length && !text.endsWith("\n") ? "\n" : ""}/${relPath}\n`);
  }
  const tracked = git(repo, ["ls-files", "--", relPath]).trim().length > 0;
  return { excluded: true, tracked };
}

export function writePrDescription(input: PrDescriptionInput): PrDescriptionResult {
  const warnings: string[] = [];
  if (/[\r\n]/.test(input.title) || input.title.trim().length === 0) throw new Error("title must be one non-empty line");
  if (input.title.length > 72) warnings.push(`title is ${input.title.length} characters (about 72 is the target)`);
  const head = input.head ?? "HEAD";
  const range = `${revParse(input.repo, input.base)}..${revParse(input.repo, head)}`;
  const nameStatus = git(input.repo, ["-c", "core.quotepath=off", "diff", "--name-status", "--no-renames", `${input.base}...${head}`, "--"])
    .split("\n").filter(Boolean).map((l) => l.split("\t") as [string, string]);
  const label: Record<string, string> = { A: "added", M: "modified", D: "deleted", T: "type changed" };
  const files = nameStatus.map(([s, p]) => `- \`${p}\` (${label[s[0]!] ?? s})`).join("\n") || "- (no files changed)";
  const commits = git(input.repo, ["log", "--reverse", "--format=- %h %s", range]).trim() || "- (no commits yet)";

  const values: Record<Key, string> = {
    title: input.title.trim(),
    ticket: input.ticket ?? "n/a",
    summary: input.summary.trim(),
    type: "",
    test: input.howToTest.trim(),
    notes: (input.notes ?? "").trim() || "None.",
    files: `${nameStatus.length} file(s) changed:\n\n${files}`,
    commits,
    checklist: "",
  };
  const wanted = (input.typeOfChange ?? []).map((t) => t.toLowerCase());
  const typeDone = (item: string): boolean => wanted.some((w) => item.toLowerCase().includes(w));
  const checks = Object.entries(input.checklist ?? {});
  const checkDone = (item: string): boolean => {
    const i = item.toLowerCase();
    if (i.includes("tested locally")) return false; // only a person can confirm this
    return checks.some(([k, v]) => v && i.includes(k.toLowerCase()));
  };

  let templateUsed: string | null = null;
  let template = "";
  for (const c of TEMPLATE_CANDIDATES) {
    if (existsSync(join(input.repo, c))) {
      templateUsed = c;
      template = readFileSync(join(input.repo, c), "utf8");
      break;
    }
  }

  let out: string;
  if (templateUsed === null) {
    out =
      `# ${values.title}\n\n## Ticket\n\n${values.ticket}\n\n## Summary\n\n${values.summary}\n\n## Type of change\n\n` +
      DEFAULT_TYPES.map((t) => `- [${typeDone(t) ? "x" : " "}] ${t}`).join("\n") +
      `\n\n## How to test\n\n${values.test}\n\n## Notes for reviewer\n\n${values.notes}\n\n## File changes\n\n${values.files}\n\n## Commits\n\n${values.commits}\n\n## Checklist\n\n` +
      DEFAULT_CHECKLIST.map((c) => `- [${checkDone(c) ? "x" : " "}] ${c}`).join("\n") +
      "\n";
  } else {
    // Walk the template: keep every heading; replace the body of headings we know, tick boxes in the rest.
    const parts = template.split(/^(#{1,6} .*)$/m);
    const seen = new Set<Key>();
    let acc = parts[0] ?? "";
    for (let i = 1; i < parts.length; i += 2) {
      const headingLine = parts[i]!;
      const body = parts[i + 1] ?? "";
      const key = keyFor(headingLine.replace(/^#+\s*/, ""));
      acc += headingLine;
      if (key === "type") {
        seen.add(key);
        acc += markBoxes(body, typeDone);
      } else if (key === "checklist") {
        seen.add(key);
        acc += markBoxes(body, checkDone);
      } else if (key && key !== "title") {
        seen.add(key);
        acc += `\n\n${values[key]}\n\n`;
      } else {
        acc += markBoxes(body, checkDone);
      }
    }
    out = `# ${values.title}\n\n${acc.trim()}\n`;
    if (!seen.has("summary")) out += `\n## Summary\n\n${values.summary}\n`;
    if (!seen.has("files")) out += `\n## File changes\n\n${values.files}\n`;
    if (!seen.has("commits")) out += `\n## Commits\n\n${values.commits}\n`;
  }

  const rel = input.outputPath ?? "docs/PR_DESCRIPTION.md";
  const abs = isAbsolute(rel) ? rel : join(input.repo, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, out);
  if (!isAbsolute(rel)) {
    const ex = ensureExcluded(input.repo, rel);
    if (ex.tracked) warnings.push(`${rel} is tracked by git; .git/info/exclude cannot hide it`);
  }
  return { path: abs, templateUsed, fileCount: nameStatus.length, warnings };
}
