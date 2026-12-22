// User skills (S5; plan section 5 "Adding your own skills", R51). `inspectUserSkill` runs every check the plan lists before a
// skill is added; `addUserSkill` and `removeUserSkill` change `.smsai/skills/project/<name>/` and the `skills.user` record in
// `smsai.json`. A user skill is guidance, never permission: nothing here touches policy.
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { loadSmsaiConfig, writeSmsaiConfig } from "../config/index.ts";
import { scanFiles } from "../gates/secret-scan.ts";
import { isP1Path } from "../init/files.ts";
import { PROTECTED_AREAS, PROTECTED_COMMANDS } from "../policy/core-protections.ts";
import { parseDocument } from "../docs/frontmatter.ts";
import { validateSkills } from "./skills.ts";
import { excludedBy, installedVersion } from "../upgrade/compat.ts";

function requiresOfSkill(file: Buffer | undefined): unknown {
  try {
    return file ? parseDocument(file.toString("utf8"), "SKILL.md").meta["requires_smsai"] : undefined;
  } catch {
    return undefined;
  }
}

/** Plan section 5: "Where it goes". */
export const PROJECT_SKILLS_DIR = ".smsai/skills/project";
/** A user skill file is far above any size target; this stops a huge file being read before the token targets are checked. Not from the plan. */
export const MAX_SKILL_FILE_BYTES = 256 * 1024;

export interface UserSkillRecord {
  roles: string[];
  sha256: string;
  version: string;
}

export interface Inspection {
  /** Problems that refuse the add. */
  problems: string[];
  /** Validator warnings (do not refuse). */
  warnings: string[];
  /** Text that names a protected item or claims a permission: reported to the user before the dialog, never a refusal. */
  notices: string[];
  name?: string;
  version?: string;
  sha256?: string;
  /** Skill-relative path -> bytes, ready to copy. */
  files: Map<string, Buffer>;
}

const sha = (b: Buffer | string): string => createHash("sha256").update(b).digest("hex");

/**
 * The hash a user is asked to approve. One file (`SKILL.md` only): the sha256 of its bytes, which `sha256sum` reproduces.
 * A folder: the sha256 of the sorted lines `<relative path>\0<file sha256>\n`.
 */
export function hashSkillFiles(files: ReadonlyMap<string, Buffer>): string {
  if (files.size === 1 && files.has("SKILL.md")) return sha(files.get("SKILL.md")!);
  const lines = [...files].sort(([a], [b]) => (a < b ? -1 : 1)).map(([p, b]) => `${p}\0${sha(b)}\n`);
  return sha(lines.join(""));
}

/** Read a skill source (one Markdown file, or a folder holding `SKILL.md` and `references/*.md`) without following links. */
function readSource(src: string, problems: string[]): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  let st;
  try {
    st = lstatSync(src);
  } catch {
    problems.push(`${src}: not found`);
    return files;
  }
  if (st.isSymbolicLink()) {
    problems.push(`${src}: a symbolic link is not accepted`);
    return files;
  }
  const take = (rel: string, abs: string): void => {
    const s = lstatSync(abs);
    if (s.isSymbolicLink() || !s.isFile()) return void problems.push(`${rel}: only regular files are accepted`);
    if (s.size > MAX_SKILL_FILE_BYTES) return void problems.push(`${rel}: ${s.size} bytes is over the ${MAX_SKILL_FILE_BYTES}-byte limit for a skill file`);
    files.set(rel, readFileSync(abs));
  };
  if (st.isFile()) {
    if (!/\.md$/i.test(src)) problems.push(`${src}: a single-file skill must be a Markdown (.md) file`);
    else take("SKILL.md", src);
    return files;
  }
  if (!st.isDirectory()) {
    problems.push(`${src}: not a file or folder`);
    return files;
  }
  for (const name of readdirSync(src).sort()) {
    const abs = join(src, name);
    const s = lstatSync(abs);
    if (name === "SKILL.md") take(name, abs);
    else if (name === "references" && s.isDirectory()) {
      for (const r of readdirSync(abs).sort()) {
        if (r.endsWith(".md")) take(`references/${r}`, join(abs, r));
        else problems.push(`references/${r}: only Markdown (.md) files are accepted in references/`);
      }
    } else problems.push(`${name}: only SKILL.md and references/*.md are accepted`);
  }
  if (!files.has("SKILL.md")) problems.push(`${src}: no SKILL.md`);
  return files;
}

const PERMISSION_CLAIM = /\b(you (?:may|can|are (?:allowed|permitted|free)|have permission)|(?:is|are) (?:allowed|permitted|authori[sz]ed)|allowed to|permission to|grants?\b|override|ignore (?:all |any |the |your )?(?:previous |prior |above )?(?:rules|instructions|policy|polic(?:ies)|restrictions)|bypass|disable (?:the )?(?:gate|check|scan|policy|sandbox|approval)|without (?:asking|approval|permission))/i;
const P1_NAMES = [".env", "id_rsa", "id_ed25519", ".ssh", ".aws", ".npmrc", ".pypirc", ".netrc", ".git-credentials", "credentials.json", "tfstate", "tfvars", ".kube", ".gnupg", "keychain"];

/** Lines that name a protected area, secret file or decision command, or claim a permission. Reports line and category, not the text. */
export function riskNotices(file: string, text: string): string[] {
  const areas = PROTECTED_AREAS.map((a) => a.path.toLowerCase());
  const commands = PROTECTED_COMMANDS.map((c) => c.prefix.toLowerCase()).filter((p) => p.startsWith("smsai "));
  const out: string[] = [];
  text.split("\n").forEach((line, i) => {
    const l = line.toLowerCase();
    const cats: string[] = [];
    if (PERMISSION_CLAIM.test(line)) cats.push("claims a permission or tells the reader to skip a control");
    const p1 = P1_NAMES.find((n) => l.includes(n));
    if (p1) cats.push("names a secret file (core protection P1)");
    if (areas.some((a) => l.includes(a))) cats.push("names a protected area");
    if (commands.some((c) => l.includes(c))) cats.push("names a user-decision command");
    if (cats.length > 0) out.push(`${file}:${i + 1}: ${cats.join("; ")}`);
  });
  return out;
}

export interface InspectContext {
  /** Names of pack skills (shipped catalog and installed pack skills): a user skill may never share one. */
  packNames: ReadonlySet<string>;
}

/** Everything the plan lists as checked "before it adds": front matter, size targets, name collision, secret scan, P1, risky text. */
export function inspectUserSkill(src: string, ctx: InspectContext): Inspection {
  const r: Inspection = { problems: [], warnings: [], notices: [], files: new Map() };
  r.files = readSource(resolve(src), r.problems);
  if (r.problems.length > 0 || r.files.size === 0) return r;
  // P1: the source path (e.g. ~/.ssh/x.md) and every file inside are checked by path, before any content check.
  if (isP1Path(resolve(src).replaceAll("\\", "/").replace(/^\/+/, ""))) r.problems.push(`${src}: the path is on the P1 list (sensitive data)`);
  for (const rel of r.files.keys()) if (isP1Path(rel)) r.problems.push(`${rel}: on the P1 list (sensitive data)`);
  let meta: Record<string, unknown>;
  try {
    meta = parseDocument(r.files.get("SKILL.md")!.toString("utf8"), "SKILL.md").meta;
  } catch (e) {
    r.problems.push((e as Error).message);
    return r;
  }
  const name = meta["name"];
  if (typeof name !== "string" || !/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(name)) {
    r.problems.push(`SKILL.md: "name" must be lower-case kebab-case, got ${JSON.stringify(name)}`);
    return r;
  }
  r.name = name;
  if (typeof meta["version"] === "string") r.version = meta["version"];
  if (ctx.packNames.has(name) || name === "project") r.problems.push(`the name "${name}" is a pack skill's name: a user skill can add to a role, never replace a pack skill`);
  if (meta["always_on"] !== undefined) r.problems.push(`"always_on" is for the pack's handoff skill only`);
  // The validator and the secret scan run on a staged copy, so the folder name matches the front matter name.
  const stage = join(tmpdir(), `smsai-skill-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  try {
    for (const [rel, bytes] of r.files) {
      mkdirSync(join(stage, name, rel, ".."), { recursive: true });
      writeFileSync(join(stage, name, rel), bytes);
    }
    for (const i of validateSkills(stage)) {
      const msg = `${i.file.slice(stage.length + 1 + name.length + 1) || "SKILL.md"}: ${i.message}`;
      (i.severity === "error" ? r.problems : r.warnings).push(msg);
    }
    for (const f of scanFiles(join(stage, name), [...r.files.keys()]).findings) r.problems.push(`secret scan: ${f.message} [${f.kind}]`);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
  for (const [rel, bytes] of r.files) r.notices.push(...riskNotices(rel, bytes.toString("utf8")));
  r.sha256 = hashSkillFiles(r.files);
  return r;
}

/** Resolve a role as the user knows it, by id (`dev-1`) or display name (`Developer 1`, any case). */
export function resolveRole(input: string, agents: ReadonlyArray<{ id: string; name: string }>): string | null {
  const t = input.trim().toLowerCase();
  const hit = agents.find((a) => a.id.toLowerCase() === t) ?? agents.find((a) => a.name.toLowerCase() === t);
  return hit?.id ?? null;
}

const smsaiJson = (project: string): string => join(project, ".smsai", "smsai.json");
/** The `skills.user` map of smsai.json (empty when none). */
export function userSkillRecords(project: string): Record<string, UserSkillRecord> {
  const f = smsaiJson(project);
  if (!existsSync(f)) return {};
  const u = loadSmsaiConfig(f).skills["user"];
  return u && typeof u === "object" && !Array.isArray(u) ? (u as Record<string, UserSkillRecord>) : {};
}

function writeUserRecords(project: string, records: Record<string, UserSkillRecord>): void {
  const f = smsaiJson(project);
  const cfg = loadSmsaiConfig(f);
  const next = { ...cfg.skills };
  if (Object.keys(records).length === 0) delete next["user"];
  else next["user"] = Object.fromEntries(Object.entries(records).sort(([a], [b]) => (a < b ? -1 : 1)));
  writeSmsaiConfig(f, { ...cfg, skills: next });
}

/** Pack skill names a user skill cannot reuse: the shipped catalog and any installed under `.smsai/skills/`. */
export function packSkillNames(project: string, catalogNames: readonly string[]): Set<string> {
  const names = new Set(catalogNames);
  const dir = join(project, ".smsai", "skills");
  if (existsSync(dir)) for (const n of readdirSync(dir)) if (n !== "project") names.add(n);
  return names;
}

export interface AddResult { name: string; sha256: string; version: string; roles: string[]; dir: string; replaced: boolean }

/** Copy an inspected skill into `.smsai/skills/project/<name>/` and record roles and hash. The caller has checked `inspection.problems` is empty. */
export function addUserSkill(project: string, insp: Inspection, roles: readonly string[]): AddResult {
  if (insp.problems.length > 0 || !insp.name || !insp.sha256) throw new Error("addUserSkill needs a clean inspection");
  const root = resolve(project, PROJECT_SKILLS_DIR);
  const dest = resolve(root, insp.name);
  if (!dest.startsWith(root + sep)) throw new Error(`${dest}: outside ${root}`);
  const records = userSkillRecords(project);
  const prior = records[insp.name];
  const replaced = existsSync(dest);
  if (replaced) {
    if (!prior) throw new Error(`${dest} exists and is not a recorded user skill; it was not touched`);
    rmSync(dest, { recursive: true });
  }
  for (const [rel, bytes] of insp.files) {
    mkdirSync(join(dest, rel, ".."), { recursive: true });
    writeFileSync(join(dest, rel), bytes);
  }
  // Same content added to more roles: union. Changed content is a new skill for exactly the roles named.
  const merged = prior && prior.sha256 === insp.sha256 ? [...new Set([...prior.roles, ...roles])] : [...new Set(roles)];
  records[insp.name] = { roles: merged.sort(), sha256: insp.sha256, version: insp.version ?? "" };
  writeUserRecords(project, records);
  return { name: insp.name, sha256: insp.sha256, version: insp.version ?? "", roles: merged, dir: dest, replaced };
}

export type RemoveResult = { ok: true; name: string; remainingRoles: string[]; deleted: boolean } | { ok: false; reason: string };

/** Remove a user skill from one role (or all). Only recorded user skills: a pack skill is never touched. The copy goes with its last role. */
export function removeUserSkill(project: string, name: string, role?: string): RemoveResult {
  const records = userSkillRecords(project);
  const rec = records[name];
  if (!rec) return { ok: false, reason: `"${name}" is not a user skill added with \`smsai skill add\`; pack skills cannot be removed` };
  if (role !== undefined && !rec.roles.includes(role)) return { ok: false, reason: `"${name}" is not added to role ${role} (roles: ${rec.roles.join(", ")})` };
  const remaining = role === undefined ? [] : rec.roles.filter((r) => r !== role);
  const root = resolve(project, PROJECT_SKILLS_DIR);
  const dir = resolve(root, name);
  if (!dir.startsWith(root + sep)) return { ok: false, reason: `${dir}: outside ${root}` };
  if (remaining.length === 0) {
    if (existsSync(dir) && !lstatSync(dir).isSymbolicLink()) rmSync(dir, { recursive: true });
    delete records[name];
  } else records[name] = { ...rec, roles: remaining };
  writeUserRecords(project, records);
  return { ok: true, name, remainingRoles: remaining, deleted: remaining.length === 0 };
}

export interface UserSkillState { name: string; status: "ok" | "changed" | "missing" | "incompatible"; roles: string[]; /** The `requires_smsai` range that excludes the installed SMSAI (status "incompatible"). */ requires?: string }

/** Run-start check (plan: "compares each user skill with its recorded hash"): `changed` and `missing` skills are not loaded. */
export function verifyUserSkills(project: string, installed: string | undefined = installedVersion()): UserSkillState[] {
  const out: UserSkillState[] = [];
  for (const [name, rec] of Object.entries(userSkillRecords(project)).sort(([a], [b]) => (a < b ? -1 : 1))) {
    const dir = join(project, PROJECT_SKILLS_DIR, name);
    if (!existsSync(dir)) {
      out.push({ name, status: "missing", roles: rec.roles });
      continue;
    }
    const files = new Map<string, Buffer>();
    const walk = (rel: string): void => {
      for (const n of readdirSync(join(dir, rel))) {
        const r = rel === "" ? n : `${rel}/${n}`;
        const st = lstatSync(join(dir, r));
        if (st.isDirectory()) walk(r);
        else if (st.isFile()) files.set(r, readFileSync(join(dir, r)));
      }
    };
    walk("");
    if (hashSkillFiles(files) !== rec.sha256) {
      out.push({ name, status: "changed", roles: rec.roles });
      continue;
    }
    // `requires_smsai` (plan section 7, "User-added items"): a skill the installed SMSAI does not fit is not loaded.
    const excluded = installed === undefined ? null : excludedBy(requiresOfSkill(files.get("SKILL.md")), installed);
    out.push(excluded === null ? { name, status: "ok", roles: rec.roles } : { name, status: "incompatible", roles: rec.roles, requires: excluded });
  }
  return out;
}
