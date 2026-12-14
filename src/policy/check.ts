// `smsai policy check` (R14, and the allow-list half of R17, R18 and R29): refuses any allow
// entry for a bare interpreter or shell, a path or wildcard that reaches outside the project
// or into a protected path, or anything in the core protections; and any entry with no reason.
import { commandGlobToRegExp, normalizeCommand, pathGlobToRegExp } from "../core/glob.ts";
import {
  INLINE_CODE_FLAGS, INTERPRETERS, PROTECTED_COMMANDS, PROTECTED_PATHS, PROTECTED_PROGRAMS, TEMPLATE_PATH, WRAPPERS,
} from "./core-protections.ts";

export interface Finding {
  /** JSON path of the entry, e.g. allow.commands[2]. */
  at: string;
  rule: string;
  message: string;
}

const LISTS = {
  commands: "pattern",
  write_paths: "pattern",
  read_paths: "pattern",
  domains: "domain",
} as const;
type ListName = keyof typeof LISTS;
const TOP_LEVEL = new Set(["schema", "allow", "deny"]);

function programName(token: string): string {
  const base = token.replace(/\\/g, "/").split("/").at(-1) ?? token;
  return base.toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, "").replace(/^(python)\d+(\.\d+)?$/, "$1");
}

export function checkCommandAllow(pattern: string): Array<Omit<Finding, "at">> {
  const out: Array<Omit<Finding, "at">> = [];
  const cmd = normalizeCommand(pattern);
  if (!cmd) return [{ rule: "empty", message: "empty command pattern" }];
  if (/[;&|`<>]|\$\(|\r|\n/.test(cmd)) {
    out.push({ rule: "shell-syntax", message: "chains, pipes, redirects or substitutions can't be allowed; allow each command on its own" });
  }
  const tokens = cmd.split(" ");
  const prog = programName(tokens[0]!);
  const hasWildcard = cmd.includes("*");
  if (prog === "*" || cmd === "*") {
    out.push({ rule: "bare-interpreter", message: "a bare wildcard allows every command" });
  } else if (INTERPRETERS.has(prog)) {
    if (tokens.length === 1) out.push({ rule: "bare-interpreter", message: `"${prog}" alone runs any code; allow the exact command, e.g. "${prog} -m pytest"` });
    else if (hasWildcard) out.push({ rule: "bare-interpreter", message: `"${prog}" with a wildcard runs any code; allow the exact command` });
    else if (tokens.slice(1).some((t) => INLINE_CODE_FLAGS.has(t))) out.push({ rule: "bare-interpreter", message: `"${prog}" with an inline-code flag runs any code` });
  } else if (WRAPPERS.has(prog) && (tokens.length === 1 || hasWildcard)) {
    out.push({ rule: "bare-interpreter", message: `"${prog}" runs whatever follows it; allow the exact command` });
  }
  const re = commandGlobToRegExp(cmd);
  const seen = new Set<string>();
  const add = (protection: string, message: string) => {
    if (seen.has(protection)) return;
    seen.add(protection);
    out.push({ rule: `core-protection-${protection}`, message });
  };
  const program = PROTECTED_PROGRAMS.get(prog);
  if (program) add(program.protection, `"${prog}" ${program.why} (core protection ${program.protection})`);
  for (const p of PROTECTED_COMMANDS) {
    const prefixHit = cmd === p.prefix || cmd.startsWith(p.prefix + " ");
    if (re.test(p.sample) || prefixHit) add(p.protection, `matches "${p.sample}", which ${p.why} (core protection ${p.protection})`);
  }
  if (/hookspath/i.test(cmd)) add("P4", "changes where git hooks are read from, which runs code later outside the sandbox (core protection P4)");
  // A wildcard program position or a wrapper can reach any protected program.
  if (hasWildcard) {
    for (const [name, info] of PROTECTED_PROGRAMS) {
      if (re.test(`${name} x`)) add(info.protection, `could run "${name}", which ${info.why} (core protection ${info.protection})`);
    }
  }
  return out;
}

export function checkPathAllow(pattern: string): Array<Omit<Finding, "at">> {
  const p = pattern.trim().replace(/\\/g, "/");
  if (!p) return [{ rule: "empty", message: "empty path pattern" }];
  if (/^(\/|~|[A-Za-z]:|\$|%)/.test(p) || p.split("/").includes("..")) {
    return [{ rule: "outside-project", message: "paths must be inside the project: no absolute paths, ~, variables or .." }];
  }
  const re = pathGlobToRegExp(p.replace(/^\.\//, ""));
  const out: Array<Omit<Finding, "at">> = [];
  const seen = new Set<string>();
  for (const prot of PROTECTED_PATHS) {
    if (re.test(prot.sample) && !seen.has(prot.protection)) {
      seen.add(prot.protection);
      out.push({ rule: `core-protection-${prot.protection}`, message: `could match "${prot.sample}" (core protection ${prot.protection}); narrow the pattern` });
    }
  }
  return out;
}

export function checkDomainAllow(domain: string): Array<Omit<Finding, "at">> {
  const d = domain.trim().toLowerCase();
  if (!d) return [{ rule: "empty", message: "empty domain" }];
  if (d === "*" || /^\*\.[^.]+$/.test(d) || d.includes("/") || d.includes(" ")) {
    return [{ rule: "wide-domain", message: "allow a named domain (e.g. registry.npmjs.org), not a wildcard over a whole top-level domain" }];
  }
  return [];
}

export function checkPolicy(policy: unknown): Finding[] {
  const findings: Finding[] = [];
  if (policy === null || typeof policy !== "object" || Array.isArray(policy)) {
    return [{ at: "$", rule: "schema", message: "a policy file is one JSON object" }];
  }
  const obj = policy as Record<string, unknown>;
  if (obj.schema !== 1) findings.push({ at: "schema", rule: "schema", message: 'must be 1 ("schema": 1)' });
  for (const key of Object.keys(obj)) if (!TOP_LEVEL.has(key)) findings.push({ at: key, rule: "schema", message: "unknown field" });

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
          : listName === "write_paths" && TEMPLATE_PATH.test(value) ? []
          : checkPathAllow(value);
        for (const f of found) findings.push({ at, ...f });
      });
    }
  }
  return findings;
}
