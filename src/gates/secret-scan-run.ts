// The built-in secret scan as a check run (plan section 8 items 16 and 20, R61): the Security Reviewer's pass must
// include one of its own. It is identified by `checkKind: "secret-scan"` in its check record, which only this function
// writes; a command run through `smsai check` is always "command", so an agent cannot pass one off as the other.
import { existsSync, mkdirSync } from "node:fs";
import { writeFileAtomic, writeJsonAtomic } from "../core/json-file.ts";
import { stagedFiles } from "../git/git.ts";
import { checkPaths, CheckError, stampFields, type CheckRecord, type CheckResult } from "./check.ts";
import { formatPersonalFindings, inScope, loadPersonalRules, scanPersonalFiles } from "./personal-data.ts";
import { projectLayout } from "../run/clearance.ts";
import { formatFindings, scanFiles, type FalsePositiveMark, type UserSecretRule } from "./secret-scan.ts";
import { join } from "node:path";

export interface SecretScanCheckOptions {
  projectDir: string;
  runDir: string;
  id: string;
  /** Project's added patterns (`loadSecretRules`) and the user's approved false-positive marks (`marksFromApprovals`). */
  userRules?: readonly UserSecretRule[];
  falsePositives?: readonly FalsePositiveMark[];
}

/**
 * Scan every staged file (the files the commit will contain) and record the result like a check run: exit code 0 when
 * nothing is found, 1 for findings or when nothing is staged. The log has file, line and kind, never a value.
 */
export function runSecretScanCheck(opts: SecretScanCheckOptions): CheckResult {
  const paths = checkPaths(opts.runDir, opts.id);
  if (existsSync(paths.record)) throw new CheckError(`check id ${opts.id} already has a record; evidence is never overwritten`);
  mkdirSync(join(opts.runDir, "checks"), { recursive: true });
  const startedAt = new Date().toISOString();
  const stamp = stampFields({ projectDir: opts.projectDir, runDir: opts.runDir, checkKind: "secret-scan" });
  const files = stagedFiles(opts.projectDir);
  const { findings, skipped } = scanFiles(opts.projectDir, files, { ...(opts.userRules ? { userRules: opts.userRules } : {}), ...(opts.falsePositives ? { falsePositives: opts.falsePositives } : {}) });
  const lines = files.length === 0
    ? ["nothing is staged: there is nothing to scan"]
    : [`scanned ${files.length - skipped.length} staged file(s); skipped ${skipped.length} (binary, unreadable or over 2 MiB)`, ...formatFindings(findings), findings.length === 0 ? "no findings" : `${findings.length} finding(s)`];
  // R5: personal data in the staged docs and fixtures is a warning in the same log (file, line, kind); the exit code is unchanged.
  const personal = scanPersonalFiles(opts.projectDir, files.filter((f) => inScope(f, { docsDir: projectLayout(opts.projectDir).docs })), { nationalIds: loadPersonalRules(opts.projectDir).rules }).findings;
  if (personal.length > 0) lines.push(`personal data warning (does not fail the scan): ${personal.length} place(s)`, ...formatPersonalFindings(personal).map((l) => `  ${l}`));
  const text = lines.join("\n") + "\n";
  writeFileAtomic(paths.log, text);
  const record: CheckRecord = {
    id: opts.id, argv: ["smsai", "check", "--secret-scan"], exitCode: files.length === 0 || findings.length > 0 ? 1 : 0,
    startedAt, finishedAt: new Date().toISOString(), outputPath: paths.log, truncated: false, timedOut: false, signal: null, spawnError: null,
    totalBytes: Buffer.byteLength(text), omittedBytes: 0, ...stamp,
  };
  writeJsonAtomic(paths.record, record);
  return { record, recordPath: paths.record, tail: text };
}
