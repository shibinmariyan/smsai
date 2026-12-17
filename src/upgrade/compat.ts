// `requires_smsai` (plan section 7, "User-added items"; R10): a skill, rule or policy file whose range excludes the installed
// SMSAI is not loaded, and the run report names it. One place decides "does this item fit this version", and one lists the
// incompatible items of a project, for the loaders, the run record, `smsai upgrade` and `smsai doctor`.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseDocument } from "../docs/frontmatter.ts";
import { parseVersion, satisfies } from "./semver.ts";

export interface IncompatibleItem { kind: "skill" | "rule" | "policy"; name: string; file: string; requires: string }

/** The installed version, read from package.json (the same file `smsai --version` reads). */
export function installedVersion(): string {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  return (JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version: string }).version;
}

/** The declared range when it excludes `installed` (or cannot be read: an item that cannot be checked is not loaded), else null. */
export function excludedBy(requires: unknown, installed: string): string | null {
  if (requires === undefined) return null;
  if (typeof requires !== "string") return String(requires);
  return satisfies(installed, requires) ? null : requires;
}

/** Is a `requires_smsai` value well formed? (Every comparator must name a readable version.) */
export function rangeProblem(requires: unknown): string | null {
  if (requires === undefined) return null;
  if (typeof requires !== "string" || requires.trim() === "") return '"requires_smsai" must be a range such as ">=2.3,<3"';
  const ok = requires.split(",").map((p) => p.trim()).filter(Boolean).every((p) => {
    const m = /^(>=|<=|>|<|=)?\s*(\S+)$/.exec(p);
    return m !== null && parseVersion(m[2]!) !== null;
  });
  return ok ? null : `"requires_smsai" ${JSON.stringify(requires)} is not a readable range (use comparators such as ">=2.3,<3")`;
}

/** The `requires_smsai` of a Markdown file with JSON front matter; undefined when there is none or the file does not parse. */
export function frontMatterRequires(file: string): unknown {
  try {
    return parseDocument(readFileSync(file, "utf8"), file).meta["requires_smsai"];
  } catch {
    return undefined;
  }
}

/** The `requires_smsai` of a policy file (a top-level key of the JSON object). */
export function policyRequires(file: string): unknown {
  try {
    return (JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>)["requires_smsai"];
  } catch {
    return undefined;
  }
}

/** Project skills and rules by their files, the project policy file, and an organisation policy file when given. */
export function findIncompatible(projectDir: string, installed: string, orgPolicyFile?: string): IncompatibleItem[] {
  const out: IncompatibleItem[] = [];
  const add = (kind: IncompatibleItem["kind"], name: string, file: string, requires: unknown): void => {
    const r = excludedBy(requires, installed);
    if (r !== null) out.push({ kind, name, file, requires: r });
  };
  const skills = join(projectDir, ".smsai", "skills", "project");
  if (existsSync(skills)) {
    for (const d of readdirSync(skills).sort()) {
      const f = join(".smsai", "skills", "project", d, "SKILL.md");
      if (existsSync(join(projectDir, f))) add("skill", d, f, frontMatterRequires(join(projectDir, f)));
    }
  }
  const rules = join(projectDir, ".smsai", "rules");
  if (existsSync(rules)) for (const f of readdirSync(rules).sort()) if (f.endsWith(".md")) add("rule", f.replace(/\.md$/, ""), join(".smsai", "rules", f), frontMatterRequires(join(rules, f)));
  if (existsSync(join(projectDir, ".smsai", "policy.json"))) add("policy", "project", join(".smsai", "policy.json"), policyRequires(join(projectDir, ".smsai", "policy.json")));
  if (orgPolicyFile && existsSync(orgPolicyFile)) add("policy", "organisation", orgPolicyFile, policyRequires(orgPolicyFile));
  return out;
}

/** Plain-language line for a report, a view or `doctor`. */
export function describeIncompatible(i: IncompatibleItem, installed: string): string {
  const what = i.kind === "policy" ? `${i.name} policy file` : `${i.kind} ${i.name}`;
  const effect = i.kind === "policy" ? "its allow entries are not loaded (its deny entries still apply)" : "it is not loaded";
  return `${what} needs SMSAI ${i.requires}; this is ${installed}, so ${effect}`;
}
