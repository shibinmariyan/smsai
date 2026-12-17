// Skill loader and validator (S2). A skill is `<dir>/<name>/SKILL.md` with JSON front matter (plan section 5 and 6) and
// optional `references/<ref>.md`, each with its own front matter. Sizes use a characters/4 ESTIMATE, not a tokenizer count.
import { rangeProblem } from "../upgrade/compat.ts";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parseDocument } from "../docs/frontmatter.ts";

/** Plan section 5 "Loading only what is needed": body < 2,000 tokens, reference < 3,000, description ~30-60. */
export const SIZE_TARGETS = { body: 2000, reference: 3000, descriptionMin: 30, descriptionMax: 60, alwaysOnBody: 1000 } as const;
/** The only skill allowed to be always-on (plan section 5, "Deterministic triggers"). */
export const ALWAYS_ON_SKILL = "handoff";

/** Token ESTIMATE: characters / 4, rounded up. Not a tokenizer count; messages say "estimated". */
export const estimateTokens = (text: string): number => Math.ceil(text.length / 4);

export interface SkillIssue {
  file: string;
  severity: "error" | "warning";
  message: string;
}

export interface SkillReference {
  /** File stem, e.g. `fastapi`. */
  name: string;
  file: string;
  meta: Record<string, unknown>;
  body: string;
}

export interface Skill {
  /** Folder name. */
  name: string;
  dir: string;
  file: string;
  meta: Record<string, unknown>;
  body: string;
  references: SkillReference[];
}

export interface LoadedSkills {
  skills: Skill[];
  /** Folders or files that could not be read or parsed (always errors). */
  issues: SkillIssue[];
}

/** Folders inside a skills folder that are not skills: user skills live in `<skills>/project/<name>/` (plan section 5). */
export const RESERVED_SKILL_DIRS: readonly string[] = ["project"];

const isDir = (p: string): boolean => existsSync(p) && statSync(p).isDirectory();

function readParsed(file: string, issues: SkillIssue[]): { meta: Record<string, unknown>; body: string } | undefined {
  try {
    const { meta, body } = parseDocument(readFileSync(file, "utf8"), file);
    return { meta, body };
  } catch (err) {
    issues.push({ file, severity: "error", message: (err as Error).message });
    return undefined;
  }
}

/** Load every `<dir>/<name>/SKILL.md` and its references. Unparsable files become issues, not exceptions. */
export function loadSkills(dir: string): LoadedSkills {
  const skills: Skill[] = [];
  const issues: SkillIssue[] = [];
  if (!isDir(dir)) return { skills, issues: [{ file: dir, severity: "error", message: "skills folder does not exist" }] };
  for (const name of readdirSync(dir).sort()) {
    const sdir = join(dir, name);
    if (!isDir(sdir) || RESERVED_SKILL_DIRS.includes(name)) continue;
    const file = join(sdir, "SKILL.md");
    if (!existsSync(file)) {
      issues.push({ file: sdir, severity: "error", message: "skill folder has no SKILL.md" });
      continue;
    }
    const parsed = readParsed(file, issues);
    if (!parsed) continue;
    const references: SkillReference[] = [];
    const rdir = join(sdir, "references");
    if (isDir(rdir)) {
      for (const f of readdirSync(rdir).sort()) {
        if (!f.endsWith(".md")) continue;
        const rp = readParsed(join(rdir, f), issues);
        if (rp) references.push({ name: f.slice(0, -3), file: join(rdir, f), ...rp });
      }
    }
    skills.push({ name, dir: sdir, file, ...parsed, references });
  }
  return { skills, issues };
}

const KEBAB = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
const nonEmpty = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";

const SKILL_KEYS = new Set(["schema", "name", "description", "version", "owner", "triggers", "detected_by", "references", "always_on", "always_on_cost", "requires_smsai"]);
const REFERENCE_KEYS = new Set(["schema", "skill", "reference", "written_for", "verified", "verified_note"]);

function validateSkill(s: Skill, out: SkillIssue[]): void {
  const err = (message: string): void => void out.push({ file: s.file, severity: "error", message });
  const warn = (message: string): void => void out.push({ file: s.file, severity: "warning", message });
  const m = s.meta;
  if (m.schema !== 1) err(`"schema" must be 1, got ${JSON.stringify(m.schema)}`);
  if (m.name !== s.name) err(`"name" is ${JSON.stringify(m.name)} but the folder is "${s.name}"`);
  if (!KEBAB.test(s.name)) err(`folder name "${s.name}" is not lower-case kebab-case`);
  if (!nonEmpty(m.version) || !SEMVER.test(m.version)) err(`"version" must be a semantic version, got ${JSON.stringify(m.version)}`);
  if (!nonEmpty(m.owner)) err(`"owner" must be a non-empty string`);
  if (!nonEmpty(m.description)) err(`"description" must be a non-empty string`);
  else {
    // Rule 3: "Use when ...". Description size is an approximate target (~30-60 tokens), so out of range is a warning.
    // Two shipped skills (handoff, implementation-checklist) read "Use at ..." / "Use before ...", which still states a concrete signal.
    if (!/^use\b/i.test(m.description)) err(`"description" must start with "Use" (plan section 5, rule 3: "Use when ...")`);
    else if (!/^use when\b/i.test(m.description)) warn(`"description" should start with "Use when" (plan section 5, rule 3)`);
    const t = estimateTokens(m.description);
    if (t > SIZE_TARGETS.descriptionMax) warn(`description is about ${t} estimated tokens (chars/4); target is ${SIZE_TARGETS.descriptionMin}-${SIZE_TARGETS.descriptionMax}`);
    else if (t < SIZE_TARGETS.descriptionMin) warn(`description is about ${t} estimated tokens (chars/4); target is ${SIZE_TARGETS.descriptionMin}-${SIZE_TARGETS.descriptionMax}`);
  }
  const trig = m.triggers as Record<string, unknown> | undefined;
  if (trig === null || typeof trig !== "object" || Array.isArray(trig)) err(`"triggers" must be an object with "keywords" and "paths" arrays`);
  else {
    if (!isStringArray(trig.keywords)) err(`"triggers.keywords" must be an array of strings`);
    if (!isStringArray(trig.paths)) err(`"triggers.paths" must be an array of strings`);
  }
  if (m.detected_by !== undefined && !isStringArray(m.detected_by)) err(`"detected_by" must be an array of strings`);
  if (m.references !== undefined && !isStringArray(m.references)) err(`"references" must be an array of strings`);
  const rp = rangeProblem(m.requires_smsai);
  if (rp) err(rp);
  for (const k of Object.keys(m)) if (!SKILL_KEYS.has(k)) warn(`unknown front matter key "${k}"`);

  // Always-on: boolean, only `handoff`, and it must record its cost (plan section 5).
  if (m.always_on !== undefined && typeof m.always_on !== "boolean") err(`"always_on" must be a boolean`);
  const alwaysOn = m.always_on === true;
  if (alwaysOn && s.name !== ALWAYS_ON_SKILL) err(`only "${ALWAYS_ON_SKILL}" may be always_on`);
  if (s.name === ALWAYS_ON_SKILL && !alwaysOn) err(`"${ALWAYS_ON_SKILL}" must be always_on`);
  if (alwaysOn && !nonEmpty(m.always_on_cost)) err(`an always_on skill must record its cost in "always_on_cost"`);
  if (!alwaysOn && m.always_on_cost !== undefined) warn(`"always_on_cost" is set on a skill that is not always_on`);

  const bodyTokens = estimateTokens(s.body);
  if (bodyTokens >= SIZE_TARGETS.body) err(`body is about ${bodyTokens} estimated tokens (chars/4); the limit is under ${SIZE_TARGETS.body}`);
  if (alwaysOn && bodyTokens >= SIZE_TARGETS.alwaysOnBody) err(`always_on body is about ${bodyTokens} estimated tokens (chars/4); its recorded cost is under ${SIZE_TARGETS.alwaysOnBody}`);

  // References: listed <-> present, both ways.
  const listed = isStringArray(m.references) ? m.references : [];
  const present = new Set(s.references.map((r) => r.name));
  for (const r of listed) {
    if (!present.has(r)) out.push({ file: join(s.dir, "references", `${r}.md`), severity: "error", message: `reference "${r}" is listed in the SKILL.md front matter but the file does not exist` });
  }
  for (const r of s.references) {
    if (!listed.includes(r.name)) out.push({ file: r.file, severity: "error", message: `reference file is not listed in the "references" of ${s.file}` });
  }
  // Rule 4: the body ends with a table of its references.
  for (const r of listed) if (!s.body.includes(`${r}.md`)) warn(`the body does not mention references/${r}.md (plan section 5, rule 4: end with a table of references)`);
  if (s.references.length > 0 && !/\|/.test(s.body.slice(-Math.max(400, s.body.length >> 3)))) warn("the body does not end with a table of references (plan section 5, rule 4)");

  for (const r of s.references) validateReference(s, r, out);
}

function validateReference(s: Skill, r: SkillReference, out: SkillIssue[]): void {
  const err = (message: string): void => void out.push({ file: r.file, severity: "error", message });
  const warn = (message: string): void => void out.push({ file: r.file, severity: "warning", message });
  const m = r.meta;
  if (m.schema !== 1) err(`"schema" must be 1, got ${JSON.stringify(m.schema)}`);
  if (m.skill !== s.name) err(`"skill" is ${JSON.stringify(m.skill)} but the folder is "${s.name}"`);
  if (m.reference !== r.name) err(`"reference" is ${JSON.stringify(m.reference)} but the file is "${r.name}.md"`);
  if (!nonEmpty(m.written_for)) err(`"written_for" must name the framework versions the reference was written for (plan section 5, rule 6)`);
  if (typeof m.verified !== "boolean") err(`"verified" must be a boolean, got ${JSON.stringify(m.verified)}`);
  else if (!m.verified && !nonEmpty(m.verified_note)) warn(`an unverified reference should say why in "verified_note"`);
  for (const k of Object.keys(m)) if (!REFERENCE_KEYS.has(k)) warn(`unknown front matter key "${k}"`);
  const t = estimateTokens(r.body);
  if (t >= SIZE_TARGETS.reference) err(`reference is about ${t} estimated tokens (chars/4); the limit is under ${SIZE_TARGETS.reference}`);
}

/** All issues for the skills under `dir` (errors and warnings), each with the file path. No errors means valid. */
export function validateSkills(dir: string): SkillIssue[] {
  const { skills, issues } = loadSkills(dir);
  const out = [...issues];
  for (const s of skills) validateSkill(s, out);
  return out;
}

export interface UnverifiedReference {
  skill: string;
  reference: string;
  file: string;
  note?: string;
}

/** References whose `verified` is not `true` (for the release check, S5: plan section 5 rule 6). */
export function unverifiedReferences(dir: string): UnverifiedReference[] {
  const out: UnverifiedReference[] = [];
  for (const s of loadSkills(dir).skills) {
    for (const r of s.references) {
      if (r.meta.verified === true) continue;
      out.push({ skill: s.name, reference: r.name, file: r.file, ...(typeof r.meta.verified_note === "string" ? { note: r.meta.verified_note } : {}) });
    }
  }
  return out;
}
