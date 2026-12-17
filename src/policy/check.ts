// `smsai policy check` (R14, and the allow-list half of R17, R18 and R29): refuses any allow
// entry for a bare interpreter, shell or wrapper, a script runner with a wildcard, a new
// dependency, a path outside the project or one that names a protected area or secret file,
// or anything in the core protections; and any entry with no reason.
//
// Allowlists limit mistakes; the sandbox is the boundary (plan section 8, item 10). Generated
// deny rules for the core protections sit above every allow, so broad patterns such as
// `src/**` stay safe; this check refuses entries that aim at protected things or can't be bounded.
import { rangeProblem } from "../upgrade/compat.ts";
import { commandGlobToRegExp, normalizeCommand, pathGlobToRegExp } from "../core/glob.ts";
import {
  ENV_RUNNERS, INLINE_CODE_FLAGS, INTERPRETERS, NODE_PACKAGE_MANAGERS, PACKAGE_RUNNERS, PROTECTED_AREAS, PROTECTED_COMMANDS,
  PROTECTED_PROGRAMS, SECRET_BASENAMES, SECRET_EXTENSIONS, TARGET_RUNNERS, TEMPLATE_PATH, WRAPPERS,
} from "./core-protections.ts";

export interface Finding {
  /** JSON path of the entry, e.g. allow.commands[2]. */
  at: string;
  rule: string;
  message: string;
}
type Issue = Omit<Finding, "at">;

const LISTS = {
  commands: "pattern",
  write_paths: "pattern",
  read_paths: "pattern",
  domains: "domain",
} as const;
type ListName = keyof typeof LISTS;
/** Policy kinds beyond the allow and deny lists (plan section 8 items 11 and 12): each is a list of entries with a required `reason`. */
export const KIND_SECTIONS = ["protected_paths", "forbidden_paths", "required_stages", "budgets", "branch_rules", "check_commands"] as const;
const TOP_LEVEL = new Set(["schema", "requires_smsai", "allow", "deny", ...KIND_SECTIONS]);

function programName(token: string): string {
  const base = token.replace(/\\/g, "/").split("/").at(-1) ?? token;
  return base.toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, "").replace(/^(python)\d+(\.\d+)?$/, "$1");
}

const isFlag = (t: string) => t.startsWith("-");
const outsideProject = (p: string) => /^(\/|~|[A-Za-z]:|\$|%)/.test(p) || p.replace(/\\/g, "/").split("/").includes("..");

// git global options that take a separate value.
const GIT_OPTS_WITH_VALUE = new Set(["-C", "--namespace", "--super-prefix", "--list-cmds", "--attr-source"]);
const GIT_OPTS_REFUSED = ["-c", "--config-env", "--exec-path", "--git-dir", "--work-tree"];

/** Strip git's global options so `git -C . push` is checked as `git push`. */
function normalizeGit(tokens: string[], issues: Issue[]): string[] {
  let i = 1;
  while (i < tokens.length && isFlag(tokens[i]!)) {
    const t = tokens[i]!;
    const name = t.split("=")[0]!;
    if (GIT_OPTS_REFUSED.includes(name)) {
      issues.push({ rule: "core-protection-P4",
        message: `git ${name} can point git at other config, hooks or repositories, or define aliases that run shell commands (core protection P4)` });
      return tokens;
    }
    if (GIT_OPTS_WITH_VALUE.has(name) && !t.includes("=")) {
      const value = tokens[i + 1] ?? "";
      if (name === "-C" && outsideProject(value)) issues.push({ rule: "outside-project", message: "git -C must stay inside the project" });
      i += 2;
    } else {
      i += 1;
    }
  }
  return ["git", ...tokens.slice(i)];
}

function protectedMatches(cmd: string, original: string, wildcard: boolean, add: (p: string, m: string) => void): void {
  const prog = programName(cmd.split(" ")[0]!);
  const program = PROTECTED_PROGRAMS.get(prog);
  if (program) add(program.protection, `"${prog}" ${program.why} (core protection ${program.protection})`);
  const res = [commandGlobToRegExp(cmd), commandGlobToRegExp(original)];
  for (const p of PROTECTED_COMMANDS) {
    const prefixHit = cmd === p.prefix || cmd.startsWith(p.prefix + " ");
    if (prefixHit || res.some((re) => re.test(p.sample))) add(p.protection, `matches "${p.sample}", which ${p.why} (core protection ${p.protection})`);
  }
  if (/hookspath/i.test(cmd)) add("P4", "changes where git hooks are read from, which runs code later outside the sandbox (core protection P4)");
  if (wildcard) {
    for (const [name, info] of PROTECTED_PROGRAMS) {
      if (res.some((re) => re.test(`${name} x`))) add(info.protection, `could run "${name}", which ${info.why} (core protection ${info.protection})`);
    }
  }
}

function checkTokens(tokens: string[], depth: number): Issue[] {
  const issues: Issue[] = [];
  const original = tokens.join(" ");
  const prog = programName(tokens[0]!);
  const args = tokens.slice(1);
  const wildcard = original.includes("*");
  const positional = args.filter((t) => !isFlag(t));
  const sub = positional[0];

  if (prog === "*") {
    return [{ rule: "bare-interpreter", message: "a wildcard program allows every command" }];
  }
  if (WRAPPERS.has(prog)) {
    issues.push({ rule: "wrapper", message: `"${prog}" runs whatever follows it; allow the command itself` });
  } else if (NODE_PACKAGE_MANAGERS.has(prog)) {
    if (args.some((t) => INLINE_CODE_FLAGS.has(t))) issues.push({ rule: "bare-interpreter", message: `"${prog}" with an inline-code flag runs any code` });
    if (!sub || sub.includes("*")) {
      if (wildcard) issues.push({ rule: "script-runner", message: `"${prog}" with a wildcard runs any script or package` });
    } else if (["exec", "x", "dlx"].includes(sub)) {
      issues.push({ rule: "script-runner", message: `"${prog} ${sub}" runs any package; allow the exact script instead` });
    } else if (["run", "run-script"].includes(sub) && (positional.length < 2 || positional[1]!.includes("*"))) {
      issues.push({ rule: "script-runner", message: `"${prog} ${sub}" needs a fixed script name; agents can edit the manifest, so a wildcard runs anything` });
    } else {
      issues.push(...dependencyCheck(tokens));
    }
  } else if (INTERPRETERS.has(prog)) {
    if (args.length === 0) issues.push({ rule: "bare-interpreter", message: `"${prog}" alone runs any code; allow the exact command, e.g. "${prog} -m pytest"` });
    else if (wildcard) issues.push({ rule: "bare-interpreter", message: `"${prog}" with a wildcard runs any code; allow the exact command` });
    else if (args.some((t) => INLINE_CODE_FLAGS.has(t))) issues.push({ rule: "bare-interpreter", message: `"${prog}" with an inline-code flag runs any code` });
    else if (args[0] === "-m" && args[1] === "pip") issues.push(...dependencyCheck(["pip", ...args.slice(2)]));
  } else if (PACKAGE_RUNNERS.has(prog)) {
    const inner = args.slice(args.findIndex((t) => !isFlag(t)));
    if (positional.length === 0 || wildcard) issues.push({ rule: "script-runner", message: `"${prog}" with a wildcard can fetch and run any package; allow the exact command` });
    else if (depth < 3) issues.push(...checkTokens(inner, depth + 1));
  } else if (TARGET_RUNNERS.has(prog) && wildcard) {
    issues.push({ rule: "script-runner", message: `"${prog}" with a wildcard runs any target; allow each target` });
  } else if (ENV_RUNNERS.has(prog)) {
    if (sub === "run") {
      const afterRun = args.slice(args.indexOf("run") + 1);
      const first = afterRun.findIndex((t) => !isFlag(t));
      const inner = first === -1 ? [] : afterRun.slice(first);
      if (inner.length === 0 || wildcard) issues.push({ rule: "script-runner", message: `"${prog} run" with a wildcard runs anything; allow the exact command` });
      else if (depth < 3) issues.push(...checkTokens(inner, depth + 1));
    } else {
      issues.push(...dependencyCheck(tokens));
    }
  } else if (prog === "find" && args.some((t) => ["-exec", "-execdir", "-ok", "-okdir", "-delete"].includes(t))) {
    issues.push({ rule: "wrapper", message: "find with -exec, -ok or -delete runs other commands or deletes; allow the command itself" });
  } else {
    issues.push(...dependencyCheck(tokens));
  }

  const normalized = prog === "git" ? normalizeGit(tokens, issues).join(" ") : original;
  const seen = new Set(issues.map((i) => i.rule));
  protectedMatches(normalized, original, wildcard, (protection, message) => {
    const rule = `core-protection-${protection}`;
    if (seen.has(rule)) return;
    seen.add(rule);
    issues.push({ rule, message });
  });
  return issues;
}

const INSTALL_SUBS = new Set(["install", "i", "add", "update", "up", "upgrade", "ci", "sync", "get", "require"]);
const NEEDS_IGNORE_SCRIPTS = new Set(["npm", "pnpm", "yarn", "bun"]);

/** A new dependency goes through the dependency check and the user (item 19), never a standing allow. */
function dependencyCheck(tokens: string[]): Issue[] {
  const prog = programName(tokens[0]!);
  const positional = tokens.slice(1).filter((t) => !isFlag(t));
  const sub = positional[0];
  if (prog === "dotnet" && sub === "add" && positional[2] === "package") return [newDependency(tokens)];
  if (prog === "dotnet" && sub === "add" && positional[1] === "package") return [newDependency(tokens)];
  if (prog === "gem" && sub === "install") return [newDependency(tokens)];
  if (!sub || !INSTALL_SUBS.has(sub)) return [];
  const known = NEEDS_IGNORE_SCRIPTS.has(prog) || ["pip", "pip3", "uv", "poetry", "pdm", "pipenv", "cargo", "go", "composer", "gem"].includes(prog);
  if (!known) return [];
  // `pip install -r requirements.txt`, `pip install -e .` and `pip install .` install what's already declared.
  const declared = tokens.some((t) => t === "-r" || t.startsWith("--requirement") || t === "-e" || t === "--editable") || positional.slice(1).every((t) => t === ".");
  const names = positional.slice(1).filter((t) => t !== "." && !t.startsWith("./"));
  if (names.length > 0 && !declared && !(prog === "uv" && sub === "sync") && !(prog === "go" && sub === "get" && names.length === 0)) {
    return [newDependency(tokens)];
  }
  if (["add", "require"].includes(sub) || (prog === "go" && sub === "get")) return [newDependency(tokens)];
  if (NEEDS_IGNORE_SCRIPTS.has(prog) && ["install", "i", "ci", "add"].includes(sub)
    && !tokens.some((t) => t === "--ignore-scripts" || t === "--mode=skip-build")) {
    return [{ rule: "install-scripts", message: `"${tokens.join(" ")}" runs packages' install scripts; add --ignore-scripts, or add install scripts as a request (item 10)` }];
  }
  return [];
}

function newDependency(tokens: string[]): Issue {
  return { rule: "new-dependency", message: `"${tokens.join(" ")}" adds a dependency; new dependencies go through the dependency check and the user's approval (item 19), not a standing allow` };
}

export function checkCommandAllow(pattern: string): Issue[] {
  const cmd = normalizeCommand(pattern);
  if (!cmd) return [{ rule: "empty", message: "empty command pattern" }];
  const issues: Issue[] = [];
  if (/[;&|`<>]|\$\(|\r|\n/.test(cmd)) {
    issues.push({ rule: "shell-syntax", message: "chains, pipes, redirects or substitutions can't be allowed; allow each command on its own" });
  }
  return [...issues, ...checkTokens(cmd.split(" "), 0)];
}

/** Does a glob segment match a literal name? */
function segmentMatches(glob: string, name: string): boolean {
  return pathGlobToRegExp(glob).test(name);
}

/** Can two single-segment globs (`*`, `?`, literals) match the same name? */
export function segmentsOverlap(a: string, b: string): boolean {
  const memo = new Map<string, boolean>();
  const f = (i: number, j: number): boolean => {
    const key = `${i},${j}`;
    const hit = memo.get(key);
    if (hit !== undefined) return hit;
    let r: boolean;
    if (i === a.length && j === b.length) r = true;
    else if (i < a.length && a[i] === "*") r = f(i + 1, j) || (j < b.length && f(i, j + 1));
    else if (j < b.length && b[j] === "*") r = f(i, j + 1) || (i < a.length && f(i + 1, j));
    else if (i === a.length || j === b.length) r = false;
    else r = (a[i] === "?" || b[j] === "?" || a[i] === b[j]) && f(i + 1, j + 1);
    memo.set(key, r);
    return r;
  };
  return f(0, 0);
}

/**
 * Can the pattern write inside a root area? A leading `**` is read as "any folder of the
 * project's own code", not as reaching into `.git/` or `.smsai/` (generated deny rules hold
 * those); an entry has to name the area, or be a whole-project wildcard, to be refused.
 */
function reachesArea(p: string[], area: string[], atRoot: boolean): boolean {
  if (area.length === 0) return true;
  if (p.length === 0) return false;
  if (p[0] === "**") {
    if (atRoot) return reachesArea(p.slice(1), area, false);
    return true;
  }
  if (!segmentMatches(p[0]!, area[0]!)) return false;
  return reachesArea(p.slice(1), area.slice(1), false);
}

/** The secret name a last path segment can write, if any. */
function secretNameFor(last: string): string | undefined {
  if (last === "*" || last === "**") return undefined; // broad: held by the generated deny rules
  const suffix = /^\*([^*?]+)$/.exec(last)?.[1];
  if (suffix !== undefined) {
    // "*.test.js": judge by real names it writes, not by odd ones like ".env.test.js".
    const ext = suffix.split(".").at(-1)!.toLowerCase();
    const samples = [`x${suffix}`, suffix.replace(/^\./, "")];
    return SECRET_BASENAMES.find((b) => samples.some((n) => pathGlobToRegExp(b).test(n)))
      ?? (SECRET_EXTENSIONS.has(ext) ? `*.${ext}` : undefined);
  }
  if (!/[*?[]/.test(last)) return SECRET_BASENAMES.find((b) => segmentsOverlap(last, b));
  // Other wildcard names ("Dockerfile*", "SEC-*.md", "credentials*"): judge by the names they are aimed at, not by odd
  // overlaps such as "Dockerfile.pem" or "SEC-x.tfstate.md", which a broader "dir/**" rule covers too (held by the
  // generated deny rules). Each wildcard is read as empty or as a plain word; a pattern whose literal stem starts a
  // secret name ("credentials*", "id_rsa*") is also tried with each secret extension.
  const fill = (f: string): string => last.replace(/\[[^\]]*\]/g, "x").replace(/\*/g, f).replace(/\?/g, "x");
  const plain = [fill(""), fill("x")];
  const withExt = [...SECRET_EXTENSIONS, "json", "env"].map((e) => fill(`.${e}`));
  return SECRET_BASENAMES.find((b) => {
    const re = pathGlobToRegExp(b);
    return plain.some((n) => re.test(n)) || (literalStem(last, b) && withExt.some((n) => re.test(n)));
  });
}

/** "credentials*" is aimed at "credentials*.json"; "Dockerfile*" is not aimed at "*.pem": the pattern's literal stem must start the secret name. */
function literalStem(last: string, secret: string): boolean {
  const stem = /^[^*?[]+/.exec(last)?.[0] ?? "";
  const secretStem = /^[^*?[]*/.exec(secret)?.[0] ?? "";
  return stem.length > 0 && secretStem.length > 0 && (secretStem.startsWith(stem) || stem.startsWith(secretStem));
}

export function checkPathAllow(pattern: string): Issue[] {
  const raw = pattern.trim().replace(/\\/g, "/");
  if (!raw) return [{ rule: "empty", message: "empty path pattern" }];
  if (outsideProject(raw)) {
    return [{ rule: "outside-project", message: "paths must be inside the project: no absolute paths, ~, variables or .." }];
  }
  const p = raw.replace(/^(\.\/)+/, "");
  const segs = p.split("/").filter((s) => s !== "" && s !== ".");
  if (segs.length === 0 || segs.every((s) => s === "**" || s === "*")) {
    return [{ rule: "whole-project", message: "a wildcard over the whole project includes .git, .smsai and secret files; list the folders agents write" }];
  }
  const issues: Issue[] = [];
  const seen = new Set<string>();
  const add = (protection: string, message: string) => {
    if (seen.has(protection)) return;
    seen.add(protection);
    issues.push({ rule: `core-protection-${protection}`, message });
  };
  const re = pathGlobToRegExp(p);
  for (const area of PROTECTED_AREAS) {
    const hit = area.dir ? reachesArea(segs, area.path.split("/"), true) : re.test(area.path);
    if (hit) add(area.protection, `can write "${area.path}${area.dir ? "/" : ""}" (core protection ${area.protection}); narrow the pattern`);
  }
  const last = segs.at(-1)!;
  if (!TEMPLATE_PATH.test(p)) {
    const secret = secretNameFor(last);
    if (secret) add("P1", `can write files named like "${secret}", which hold secrets (core protection P1)`);
  }
  return issues;
}

export function checkDomainAllow(domain: string): Array<Omit<Finding, "at">> {
  const d = domain.trim().toLowerCase();
  if (!d) return [{ rule: "empty", message: "empty domain" }];
  if (d === "*" || /^\*\.[^.]+$/.test(d) || d.includes("/") || d.includes(" ")) {
    return [{ rule: "wide-domain", message: "allow a named domain (e.g. registry.npmjs.org), not a wildcard over a whole top-level domain" }];
  }
  return [];
}

const STAGE_ID = /^[a-z][a-z0-9-]{0,40}$/;
const BRANCH_TEXT = /^[A-Za-z0-9._/*-]+$/;
export const BUDGET_SCOPES = ["run", "stage", "agent", "fallback"] as const;
export const FALLBACK_KEYS = ["agent_starts_per_stage", "fix_rounds_per_finding", "minutes_per_stage"] as const;
export const BRANCH_RULES = ["prefix", "protected_branch"] as const;
const posInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0;

/** A path pattern a policy protects or forbids: inside the project, and not empty. Tightening, so no core-protection check applies. */
function checkProtectedPath(pattern: string): Issue[] {
  const raw = pattern.trim().replace(/\\/g, "/");
  if (!raw) return [{ rule: "empty", message: "empty path pattern" }];
  if (outsideProject(raw)) return [{ rule: "outside-project", message: "paths must be inside the project: no absolute paths, ~, variables or .." }];
  return [];
}

/** The fields of one kind's entries and the check of their values. `at` is the entry's JSON path. */
function checkKindEntry(kind: (typeof KIND_SECTIONS)[number], e: Record<string, unknown>, at: string): Finding[] {
  const out: Finding[] = [];
  const bad = (rule: string, message: string, sub = ""): void => void out.push({ at: sub ? `${at}.${sub}` : at, rule, message });
  const allowed = (...keys: string[]): void => { for (const k of Object.keys(e)) if (k !== "reason" && !keys.includes(k)) bad("schema", "unknown field", k); };
  const str = (k: string): string | null => (typeof e[k] === "string" && (e[k] as string).trim() !== "" ? (e[k] as string) : (bad("schema", `"${k}" must be a non-empty string`), null));
  switch (kind) {
    case "protected_paths":
    case "forbidden_paths": {
      allowed("pattern");
      const v = str("pattern");
      if (v !== null) for (const f of checkProtectedPath(v)) out.push({ at, ...f });
      break;
    }
    case "required_stages": {
      allowed("stage");
      const v = str("stage");
      if (v !== null && !STAGE_ID.test(v)) bad("schema", '"stage" must be a stage id such as db-review');
      break;
    }
    case "budgets": {
      allowed("scope", "id", "warn_tokens", "pause_tokens", "limit");
      const scope = str("scope");
      if (scope !== null && !(BUDGET_SCOPES as readonly string[]).includes(scope)) { bad("schema", `"scope" must be one of ${BUDGET_SCOPES.join(", ")}`, "scope"); break; }
      if (scope === "run") {
        if (e["id"] !== undefined) bad("schema", 'a run budget has no "id"', "id");
      } else if (scope !== null) {
        const id = str("id");
        if (scope === "fallback" && id !== null && !(FALLBACK_KEYS as readonly string[]).includes(id)) bad("schema", `"id" must be one of ${FALLBACK_KEYS.join(", ")}`, "id");
      }
      if (scope === "fallback") {
        if (!posInt(e["limit"])) bad("schema", '"limit" must be a positive integer', "limit");
        for (const k of ["warn_tokens", "pause_tokens"]) if (e[k] !== undefined) bad("schema", "a fallback limit takes \"limit\" only", k);
      } else if (scope !== null) {
        if (e["limit"] !== undefined) bad("schema", 'only a fallback limit takes "limit"', "limit");
        for (const k of ["warn_tokens", "pause_tokens"]) if (e[k] !== undefined && !posInt(e[k])) bad("schema", `"${k}" must be a positive integer`, k);
        if (e["warn_tokens"] === undefined && e["pause_tokens"] === undefined) bad("schema", 'needs "warn_tokens" or "pause_tokens"');
        else if (posInt(e["warn_tokens"]) && posInt(e["pause_tokens"]) && e["warn_tokens"] > e["pause_tokens"]) bad("schema", "warn_tokens must not exceed pause_tokens");
      }
      break;
    }
    case "branch_rules": {
      allowed("rule", "value");
      const rule = str("rule");
      if (rule !== null && !(BRANCH_RULES as readonly string[]).includes(rule)) bad("schema", `"rule" must be one of ${BRANCH_RULES.join(", ")}`, "rule");
      const v = str("value");
      if (v !== null && (!BRANCH_TEXT.test(v) || v.includes("..") || v.startsWith("-") || v.startsWith("/") || (rule === "prefix" && /[*]/.test(v)))) {
        bad("schema", rule === "prefix" ? '"value" is a branch name start such as feature/, with no wildcard' : '"value" is a branch name or a glob such as release/*', "value");
      }
      break;
    }
    case "check_commands": {
      allowed("name", "command", "gate", "paths");
      const name = str("name");
      if (name !== null && !STAGE_ID.test(name)) bad("schema", '"name" is lowercase letters, digits and dashes', "name");
      const gate = str("gate");
      if (gate !== null && !STAGE_ID.test(gate)) bad("schema", '"gate" must be a stage id such as qa', "gate");
      const cmd = str("command");
      // A check command runs outside the agents' permission settings, so it is held to the same checks as an allowed command (R18, item 12).
      if (cmd !== null) for (const f of checkCommandAllow(cmd)) out.push({ at: `${at}.command`, ...f });
      if (e["paths"] !== undefined) {
        if (!Array.isArray(e["paths"]) || e["paths"].length === 0 || !e["paths"].every((x) => typeof x === "string")) bad("schema", '"paths" must be a non-empty list of path patterns', "paths");
        else for (const x of e["paths"] as string[]) for (const f of checkProtectedPath(x)) out.push({ at: `${at}.paths`, ...f });
      }
      break;
    }
  }
  if (typeof e["reason"] !== "string" || e["reason"].trim().length === 0) out.push({ at, rule: "reason-required", message: 'every entry needs a "reason"' });
  return out;
}

export function checkPolicy(policy: unknown): Finding[] {
  const findings: Finding[] = [];
  if (policy === null || typeof policy !== "object" || Array.isArray(policy)) {
    return [{ at: "$", rule: "schema", message: "a policy file is one JSON object" }];
  }
  const obj = policy as Record<string, unknown>;
  if (obj.schema !== 1) findings.push({ at: "schema", rule: "schema", message: 'must be 1 ("schema": 1)' });
  for (const key of Object.keys(obj)) if (!TOP_LEVEL.has(key)) findings.push({ at: key, rule: "schema", message: "unknown field" });
  const rp = rangeProblem(obj["requires_smsai"]);
  if (rp) findings.push({ at: "requires_smsai", rule: "schema", message: rp });

  for (const kind of KIND_SECTIONS) {
    const list = obj[kind];
    if (list === undefined) continue;
    if (!Array.isArray(list)) {
      findings.push({ at: kind, rule: "schema", message: "must be a list" });
      continue;
    }
    list.forEach((entry: unknown, i) => {
      const at = `${kind}[${i}]`;
      if (entry === null || typeof entry !== "object" || Array.isArray(entry)) findings.push({ at, rule: "schema", message: 'must be an object with a "reason"' });
      else findings.push(...checkKindEntry(kind, entry as Record<string, unknown>, at));
    });
  }

  for (const section of ["allow", "deny"] as const) {
    const sec = obj[section];
    if (sec === undefined) continue;
    if (sec === null || typeof sec !== "object" || Array.isArray(sec)) {
      findings.push({ at: section, rule: "schema", message: "must be an object of lists" });
      continue;
    }
    for (const [listName, list] of Object.entries(sec as Record<string, unknown>)) {
      if (!(listName in LISTS)) {
        findings.push({ at: `${section}.${listName}`, rule: "schema", message: `unknown list; expected one of ${Object.keys(LISTS).join(", ")}` });
        continue;
      }
      if (!Array.isArray(list)) {
        findings.push({ at: `${section}.${listName}`, rule: "schema", message: "must be a list" });
        continue;
      }
      const valueKey = LISTS[listName as ListName];
      list.forEach((entry: unknown, i) => {
        const at = `${section}.${listName}[${i}]`;
        if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
          findings.push({ at, rule: "schema", message: `must be an object with "${valueKey}" and "reason"` });
          return;
        }
        const e = entry as Record<string, unknown>;
        const value = e[valueKey];
        if (typeof value !== "string") {
          findings.push({ at, rule: "schema", message: `"${valueKey}" must be a string` });
          return;
        }
        if (typeof e.reason !== "string" || e.reason.trim().length === 0) {
          findings.push({ at, rule: "reason-required", message: 'every entry needs a "reason"' });
        }
        for (const k of Object.keys(e)) if (k !== valueKey && k !== "reason") findings.push({ at: `${at}.${k}`, rule: "schema", message: "unknown field" });
        if (section !== "allow") return; // denies only tighten
        const found = listName === "commands" ? checkCommandAllow(value)
          : listName === "domains" ? checkDomainAllow(value)
          : checkPathAllow(value);
        for (const f of found) findings.push({ at, ...f });
      });
    }
  }
  return findings;
}
