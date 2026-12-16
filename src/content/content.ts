// Checks the shipped content (B4): every agent has a card, every card parses and names itself, every document
// template that gets approved carries the headings the approval view reads, and the LLD template has a tests
// section the traceability gate recognises. Pure checks over files; nothing is written outside a temp folder.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseDocument, serializeDocument } from "../docs/frontmatter.ts";
import { pathGlobToRegExp } from "../core/glob.ts";
import { loadSkills } from "../skills/index.ts";
import { MESSAGES } from "../run/messages.ts";
import { DOC_FOLDERS, DOC_TYPES, approvalView, traceGate } from "../documents/index.ts";

/** Document types whose template is approved by the user (plan section 3, task tiers: BRD, TDD, LLDs with the test spec). */
export const APPROVED_TEMPLATES = ["BRD", "TDD", "LLD", "TS"] as const;
/** Templates other than the committed document types: the optional PRD (plan section 3 layout). */
export const EXTRA_TEMPLATES = ["PRD"] as const;

/**
 * Headings the approval view looks for. `src/documents/view.ts` does not export them: it matches the first heading whose
 * text matches /^in[\s-]scope/, /^out[\s-]of[\s-]scope/, /\bdecisions?\b/, /\brisks?\b/ and /\bopen questions?\b/. The templates use these
 * exact names, and the check below runs the real `approvalView` on each template to confirm it finds items under them.
 */
export const REQUIRED_HEADINGS = ["Scope", "Decisions", "Risks", "Open questions"] as const;

/** A criterion id the LLD template cites under its tests heading (used to run the real traceability gate on it). */
export const LLD_EXAMPLE_CRITERION = "BR-AREA-001.AC1";

export interface ContentProblem {
  file: string;
  message: string;
}

const norm = (s: string): string => s.trim().toLowerCase();

function agentIds(root: string, problems: ContentProblem[]): string[] {
  const file = join(root, "templates", "config", "agents.json");
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as { agents?: { id?: unknown }[] };
    return (raw.agents ?? []).map((a) => a.id).filter((id): id is string => typeof id === "string");
  } catch (err) {
    problems.push({ file, message: `cannot read the agent list: ${(err as Error).message}` });
    return [];
  }
}

function checkCards(root: string, problems: ContentProblem[]): void {
  for (const id of agentIds(root, problems)) {
    const file = join(root, "templates", "agents", `${id}.md`);
    if (!existsSync(file)) {
      problems.push({ file, message: `agent "${id}" has no card` });
      continue;
    }
    try {
      const doc = parseDocument(readFileSync(file, "utf8"), file);
      if (doc.meta.id !== id) problems.push({ file, message: `front matter id is ${JSON.stringify(doc.meta.id)}, expected "${id}"` });
      if (!Number.isInteger(doc.meta.card_version)) problems.push({ file, message: "front matter has no integer card_version" });
      if (doc.body.trim() === "") problems.push({ file, message: "card body is empty" });
    } catch (err) {
      problems.push({ file, message: (err as Error).message });
    }
  }
}

/**
 * Skills in the plan section 5 catalog that are not shipped yet (S1 covers 30 of the 39). A card may name them without a
 * problem. Remove each name when its skill ships; the content test fails if a listed skill already exists.
 */
export const PLANNED_SKILLS = [
  "stack-dotnet", "stack-java-kotlin", "stack-flutter", "stack-react-native", "stack-apple", "stack-android",
  "ui-styling", "ui-animation-graphics", "ml-in-apps",
] as const;

/** Backticked names in a card's `## Skills` section; a name with `*` (for example `stack-*`) is a family pattern. */
export function cardSkillNames(body: string): string[] {
  const at = body.search(/^## Skills\s*$/m);
  if (at === -1) return [];
  const rest = body.slice(at + 1);
  const next = rest.search(/^## /m);
  const section = next === -1 ? rest : rest.slice(0, next);
  return [...section.matchAll(/`([a-z][a-z0-9*-]*)`/g)].map((m) => m[1]!);
}

/** Every skill (or `family-*` pattern) a card names must exist in `templates/skills`, or be in PLANNED_SKILLS. */
function checkCardSkills(root: string, problems: ContentProblem[]): void {
  const shipped = loadSkills(join(root, "templates", "skills")).skills.map((s) => s.name);
  const known = new Set<string>([...shipped, ...PLANNED_SKILLS]);
  for (const id of agentIds(root, problems)) {
    const file = join(root, "templates", "agents", `${id}.md`);
    if (!existsSync(file)) continue;
    let body: string;
    try {
      body = parseDocument(readFileSync(file, "utf8"), file).body;
    } catch {
      continue; // reported by checkCards
    }
    for (const name of cardSkillNames(body)) {
      if (name.includes("*")) {
        const re = pathGlobToRegExp(name);
        if (![...known].some((k) => re.test(k))) problems.push({ file, message: `the card names skill family \`${name}\`, which matches no skill in templates/skills` });
      } else if (!known.has(name)) {
        problems.push({ file, message: `the card names skill \`${name}\`, which is not in templates/skills` });
      }
    }
  }
}

/** The Lead card's `## Runner messages` section must have an entry for every catalog id and name no other id. */
function checkLeadMessages(root: string, problems: ContentProblem[]): void {
  const file = join(root, "templates", "agents", "lead.md");
  if (!existsSync(file)) return;
  const body = readFileSync(file, "utf8");
  const at = body.indexOf("## Runner messages");
  if (at === -1) {
    problems.push({ file, message: 'the Lead card has no "## Runner messages" section' });
    return;
  }
  const next = body.indexOf("\n## ", at + 1);
  const section = body.slice(at, next === -1 ? undefined : next);
  const named = new Set([...section.matchAll(/`([a-z][a-z-]*(?:\.[a-z-]+)+)`/g)].map((m) => m[1]!));
  const catalog = new Set(MESSAGES.map((m) => m.id));
  for (const id of catalog) if (!named.has(id)) problems.push({ file, message: `catalog message ${id} has no instruction in the Lead card` });
  for (const id of named) if (!catalog.has(id)) problems.push({ file, message: `the Lead card names ${id}, which is not in the message catalog` });
}

function checkTemplates(root: string, problems: ContentProblem[]): void {
  const dir = join(root, "templates", "docs");
  for (const t of [...DOC_TYPES, ...EXTRA_TEMPLATES]) {
    const file = join(dir, `${t}.md`);
    if (!existsSync(file)) {
      problems.push({ file, message: `no template for document type ${t}` });
      continue;
    }
    try {
      const doc = parseDocument(readFileSync(file, "utf8"), file);
      if ((DOC_TYPES as readonly string[]).includes(t) && typeof doc.meta.id !== "string") problems.push({ file, message: "front matter has no id placeholder" });
    } catch (err) {
      problems.push({ file, message: (err as Error).message });
    }
  }
  for (const t of APPROVED_TEMPLATES) {
    const file = join(dir, `${t}.md`);
    if (!existsSync(file)) continue;
    try {
      const view = approvalView(file);
      const names = view.headings.map((h) => norm(h.text));
      for (const h of REQUIRED_HEADINGS) if (!names.includes(norm(h))) problems.push({ file, message: `missing heading "${h}"` });
      const found: [string, string[]][] = [
        ["In scope", view.inScope],
        ["Out of scope", view.outOfScope],
        ["Decisions", view.decisions],
        ["Risks", view.risks],
        ["Open questions", view.openQuestions],
      ];
      for (const [name, items] of found) {
        if (items.length === 0) problems.push({ file, message: `the approval view finds no items under "${name}"` });
      }
    } catch (err) {
      problems.push({ file, message: (err as Error).message });
    }
  }
  checkLldTests(join(dir, "LLD.md"), problems);
}

/** Runs the real traceability gate (phase lld) on the LLD template, with the example criterion defined by a BRD. */
function checkLldTests(file: string, problems: ContentProblem[]): void {
  if (!existsSync(file)) return;
  const tmp = mkdtempSync(join(tmpdir(), "smsai-content-"));
  try {
    const doc = parseDocument(readFileSync(file, "utf8"), file);
    if (!doc.body.includes(LLD_EXAMPLE_CRITERION)) {
      problems.push({ file, message: `the template cites no example criterion ${LLD_EXAMPLE_CRITERION}` });
      return;
    }
    const reqId = LLD_EXAMPLE_CRITERION.replace(/\.AC\d+$/, "");
    const put = (id: string, meta: Record<string, unknown>, body: string): void => {
      const type = id.split("-")[0] as keyof typeof DOC_FOLDERS;
      mkdirSync(join(tmp, "docs", DOC_FOLDERS[type]), { recursive: true });
      writeFileSync(join(tmp, "docs", DOC_FOLDERS[type], `${id}.md`), serializeDocument({ id, title: id, ...meta }, body));
    };
    put("BRD-000001", {}, `## Requirements\n\n- ${reqId}: The system shall do something.\n  - ${LLD_EXAMPLE_CRITERION}: it does it\n`);
    // Only the tests section cites the criterion, so a pass proves the section is recognised.
    const testsOnly = doc.body.split(/\r?\n/).reduce<{ out: string[]; section: string }>(
      (acc, line) => {
        const h = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
        if (h) acc.section = h[1]!;
        acc.out.push(line.includes(LLD_EXAMPLE_CRITERION) && !/test/i.test(acc.section) ? line.replaceAll(LLD_EXAMPLE_CRITERION, "") : line);
        return acc;
      },
      { out: [], section: "" },
    ).out.join("\n");
    put("LLD-000001", { task: "example task", brd: "BRD-000001" }, `## Items\n\n- ${LLD_EXAMPLE_CRITERION} item\n\n${testsOnly}`);
    const result = traceGate({ docsDir: join(tmp, "docs"), phase: "lld" });
    for (const f of result.findings) if (f.code === "no-planned-test") problems.push({ file, message: `the traceability gate does not see a planned test for ${f.id}: ${f.message}` });
  } catch (err) {
    problems.push({ file, message: (err as Error).message });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** All problems in the shipped content under `rootDir` (the package root holding `templates/`). Empty means clean. */
export function checkContent(rootDir: string): ContentProblem[] {
  const problems: ContentProblem[] = [];
  checkCards(rootDir, problems);
  checkCardSkills(rootDir, problems);
  checkLeadMessages(rootDir, problems);
  checkTemplates(rootDir, problems);
  return problems;
}
