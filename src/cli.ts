#!/usr/bin/env node
// smsai command line. M0 holds only the commands the M0 spike needs (decision M0-1):
//   smsai policy check [--file <policy.json>]
//   smsai log --verify [--smsai-dir <dir>]
//   smsai doctor --host claude-code [--project <dir>] [--generated <file>]
import { parseArgs } from "node:util";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readJson, JsonFileError } from "./core/json-file.ts";
import { checkPolicy } from "./policy/check.ts";
import { verifyLog } from "./core/audit-log.ts";
import { checkClaudeCodeSettings } from "./hosts/claude-code/settings-check.ts";

const USAGE = `usage:
  smsai policy check [--file <policy.json>]
  smsai log --verify [--smsai-dir <dir>]
  smsai doctor --host claude-code [--project <dir>] [--generated <file>]
  smsai --version`;

export function main(argv: string[], out: (s: string) => void = console.log, err: (s: string) => void = console.error): number {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    strict: true,
    options: {
      file: { type: "string" },
      verify: { type: "boolean" },
      "smsai-dir": { type: "string" },
      host: { type: "string" },
      project: { type: "string" },
      generated: { type: "string" },
      json: { type: "boolean" },
      version: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  const project = resolve(values.project ?? ".");
  const smsaiDir = resolve(values["smsai-dir"] ?? join(project, ".smsai"));
  const [cmd, sub] = positionals;

  try {
    if (values.version) {
      const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
      out(pkg.version);
      return 0;
    }
    if (values.help || !cmd) {
      out(USAGE);
      return values.help ? 0 : 2;
    }

    if (cmd === "policy" && sub === "check") {
      const file = resolve(values.file ?? join(smsaiDir, "policy.json"));
      const findings = checkPolicy(readJson(file));
      if (values.json) out(JSON.stringify({ file, findings }, null, 2));
      else if (findings.length === 0) out(`policy check: ${file}: ok`);
      else {
        out(`policy check: ${file}: ${findings.length} refused`);
        for (const f of findings) out(`  ${f.at}: ${f.message} [${f.rule}]`);
      }
      return findings.length === 0 ? 0 : 1;
    }

    if (cmd === "log" && values.verify) {
      const r = verifyLog(smsaiDir);
      if (values.json) out(JSON.stringify(r, null, 2));
      else if (r.ok) out(`log verify: ${r.entries} entries, chain intact (head ${r.head.slice(0, 12)})`);
      else {
        out(`log verify: ${r.problems.length} problem(s) in ${r.entries} entries`);
        for (const p of r.problems) out(`  ${p.file}:${p.line}: ${p.problem}`);
      }
      return r.ok ? 0 : 1;
    }

    if (cmd === "doctor") {
      if (values.host !== "claude-code") {
        err("doctor: only --host claude-code exists in M0");
        return 2;
      }
      const generatedFile = values.generated ?? join(smsaiDir, "generated.lock");
      const generatedAllow = existsSync(generatedFile)
        ? ((readJson(generatedFile) as { claude_code?: { allow?: string[] } }).claude_code?.allow ?? [])
        : undefined;
      const r = checkClaudeCodeSettings({ projectDir: project, ...(generatedAllow ? { generatedAllow } : {}) });
      if (values.json) out(JSON.stringify(r, null, 2));
      else {
        out(`doctor (claude-code): ${r.level}`);
        for (const f of r.findings) out(`  ${f.severity}: ${f.message}${f.file ? ` (${f.file})` : ""}`);
      }
      return r.ok ? 0 : 1;
    }

    err(USAGE);
    return 2;
  } catch (e) {
    if (e instanceof JsonFileError) err(`error: ${e.message}`);
    else err(`error: ${(e as Error).message}`);
    return 2;
  }
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (invokedDirectly) process.exitCode = main(process.argv.slice(2));
