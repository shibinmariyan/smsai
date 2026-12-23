#!/usr/bin/env node
// smsai command line. Each command group lives in src/commands/; this file only dispatches.
import { readFileSync, readSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { JsonFileError } from "./core/json-file.ts";
import { ConfigError } from "./config/index.ts";
import { UsageError, packageVersion, type Handler, type Io } from "./commands/common.ts";
import { approve, accept, skip } from "./commands/decide.ts";
import { init } from "./commands/init.ts";
import { dbRead } from "./commands/db-read.ts";
import { dbRequest } from "./commands/db-request.ts";
import { add } from "./commands/add.ts";
import { abort, handoff, log, runCmd, stage, status, task, tasks } from "./commands/run.ts";
import { setup, sync, uninstall, doctor } from "./commands/setup.ts";
import { approvalViewCmd, check, nextId, prDoc, question, reindex } from "./commands/misc.ts";
import { policy } from "./commands/policy.ts";
import { commit } from "./commands/commit.ts";
import { skill } from "./commands/skill.ts";
import { rule } from "./commands/rule.ts";
import { usageCmd } from "./commands/usage.ts";
import { bug } from "./commands/bug.ts";
import { dependency } from "./commands/dependency.ts";
import { upgrade } from "./commands/upgrade.ts";
import { mcpCommand } from "./commands/mcp.ts";

/** `smsai help setup` and `smsai setup --help`: the two commands, and the steps for an agent asked to set SMSAI up from its chat. */
export const SETUP_HELP = `Set up SMSAI in a project: two commands, run in the project folder.

  smsai setup --hosts <claude-code|codex|opencode>[,...] --consent-instructions
  smsai init        (in your terminal: scans, shows the facts, asks you to confirm, then syncs and runs doctor)

Add --dry-run to setup to see every file and settings entry first; nothing is written. In scripts and CI, init's steps
are: smsai init --scan, smsai init --confirm --hash <hash>, smsai sync, smsai doctor.

Asked in a coding agent's chat to "set up SMSAI for this project", an agent follows these steps:
  1. Run \`smsai setup --dry-run --hosts <this host>\` and show the user what would change. It writes nothing.
  2. Run \`smsai setup --hosts <this host> --consent-instructions\` only after the user agrees. The host asks the user
     to approve the command; the user may also run it in a terminal.
  3. Tell the user to restart the agent session if the host loads agents and instructions only when a session starts.
  4. Run \`smsai init --scan\` and show the facts: stack, check commands, base branch, folders developers may write.
  5. The user, never an agent, confirms the facts: \`smsai init\` in their own terminal, or the
     \`smsai init --confirm --hash <hash>\` line from the scan, approved in the host's dialog. These facts decide which
     commands count as checks, so an agent must not run bare \`smsai init\` or confirm them itself.
  6. Run \`smsai sync\` (the host asks the user) and \`smsai doctor\`, and report the enforcement level doctor states.
  7. Tell the user which files to commit (setup files, then the confirmed facts). Never commit for them.
`;

const USAGE = `usage: smsai <command> [options]   (every command takes --project <dir> and --json; setting up: smsai help setup)
  setup [--hosts claude-code,opencode,codex,copilot] [--mode committed|local] [--add h] [--remove h] [--dry-run] [--consent-instructions] [--consent-user-settings] [--preview-host copilot]
  sync [--dry-run]            uninstall [--dry-run]            doctor [--host <host>]   (hosts: claude-code, opencode, codex; preview: copilot)
  init                        (in a terminal: scan, show the facts, ask you to confirm them, then sync and doctor)
  init --scan                 init --confirm --hash <sha256 of facts.json>
  status                      tasks [add <request>]            task <id> [--event <e> | --merged]
  run start --task <id> --tier <tier> --plan-hash <sha256> [--profile <json>]    run resume
  run replan --task <id> --tier <tier> --plan-hash <sha256> [--profile <json>]   (after a stop: the new plan, approved with its tier)
  stage start <stage> [--run <id>] [--agent <id>]              stage block <stage> --reason <text>
  handoff check <record.json> [--run <id>] [--tokens <n>]
  check [--run <id>] [--id <id>] -- <confirmed command>      check --secret-scan [--run <id>] [--id <id>]
  approval-view <doc id|path> | plan <task> --text '<plan>' (or the plan on stdin) | flags <attempt> --record <f>
  approve <doc id> --hash <sha256> | plan <task> --hash <sha256> --tier <t> | flags <attempt> --hash <sha256>
  approve assumption <document path>#<A-id> --hash <sha256>   (hash and ref as approval-view <document> prints them)
  skip <stage> --reason <text>      accept <task> | accept records --reason <text>      abort <task> [--discard]
  commit --title <line> --summary <text> --test <text> [--base <branch>] [--ticket <id>] [--notes <text>] [--type <t>]
  next-id <BRD|TDD|LLD|TS|IMPL|QA|SEC|BUG>   (allocates the next document id)
  question add <text> [--priority p] [--blocks a,b]      reindex      pr-doc --title .. --summary .. --test .. --base <branch>
  usage [--session <id>]      log [--verify] [--tail n]      policy check [--file <policy.json>]
  usage report --run <id> [--write] [--export] | estimate --tier <tier>   (tokens and estimated cost per stage; budgets from smsai.json)
  rule add <path> [--role r]... [--stage s]... --hash <h> | remove <id> | list       (instructed rules; add and remove are the user's decision)
  policy add <path> --hash <h> | remove <id> | requests | explain <command|write|read|domain> <value>
  approve secret <file:line> --hash <sha256>   (the user marks one finding as not a secret; the commit refusal or check --secret-scan prints the exact command)
  approve request <R-id> --hash <sha256>   (the user's own approval of a policy allow or deny-removal request; view it first with approval-view <R-id>)
  approval-view <policy.json> | <rule.md> | <R-id>   (shows what a policy file, a rule or a request would do)
  doctor --verify-approvals   (documents only: approvals and what is stale downstream)
  bug new --title <t> --severity <critical|high|medium|low> --step <s>... --expected <e> --actual <a> [--environment <e>] [--attachments <a>] [--owner <role>] [--ticket <t>] [--by <user|qa|security>] [--security]
  bug show <id> | list [--status <s>] | check | fix <id>      (the Lead files user-reported bugs; QA and Security file out-of-scope ones with --by and --owner)
  bug event <id> <triage|cannot-reproduce|duplicate|wont-fix|reopen> [--of <BUG id>] [--note <t>] | set <id> [--priority <p>] [--ticket <t>] | adopt <id>   (the user's decisions)
  dependency check [--run <id>] -- <install command>     (before any package install: named in the approved design, exists, no look-alike; exit 1 refuses)
  skill suggest | confirm --hash <h> | check <path> | add <path> --role <r> --hash <h> | remove <name> [--role <r>] | list
  upgrade [--hash <view hash>]   (the user's decision: without --hash it shows the version change, migrated files, host-file diff and pack policy changes; with it, applies that view)
  skill release-check [--dir <skills>] [--deny-list <file>] [--require-deny-list]
  add <path>...                 (an agent stages its own changed files: only paths its stage may write; never .smsai/, .git/ or handoff files)
  db-request <draft.json> | show <id> | --profiles   (an agent asks for a read: stores the request, the stage ends blocked; --profiles lists profile names only)
  mcp [--project <dir>]       (started by a host from its MCP settings: the runner as an MCP tool, outside the host's sandbox)
  db-read <request-id> --query <q>   (the user's decision: runs one approved database read; prints the row count and result path only)
  --version`;

const COMMANDS: Record<string, Handler> = {
  setup, sync, uninstall, doctor, init, status, tasks, task, run: runCmd, stage, handoff, check, "approval-view": approvalViewCmd, "next-id": nextId,
  approve, skip, accept, abort, "db-read": dbRead, "db-request": dbRequest, add, question, reindex, "pr-doc": prDoc, usage: usageCmd, log, policy, commit, skill, rule, bug, dependency, upgrade,
  mcp: mcpCommand((...a) => main(...a)),
};

function readStdin(): string {
  if (process.stdin.isTTY) throw new UsageError("this command reads its text from standard input (pipe or heredoc it in)");
  return readFileSync(0, "utf8");
}

/** One line from the terminal, read synchronously (handlers are synchronous). Null without a terminal on both ends. */
export function terminalAsk(question: string): string | null {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return null;
  process.stdout.write(question);
  const buf = Buffer.alloc(1);
  let line = "";
  for (;;) {
    let n = 0;
    try { n = readSync(0, buf, 0, 1, null); } catch (e) { if ((e as NodeJS.ErrnoException).code === "EAGAIN") continue; return null; }
    if (n === 0) return line.length ? line : null;
    const ch = buf.toString("utf8");
    if (ch === "\n") return line.replace(/\r$/, "");
    line += ch;
    if (line.length > 1000) return line;
  }
}

export async function main(argv: string[], out: (s: string) => void = console.log, err: (s: string) => void = console.error, env: NodeJS.ProcessEnv = process.env, stdin: () => string = readStdin, ask: ((q: string) => string | null) | undefined = process.stdin.isTTY && process.stdout.isTTY ? terminalAsk : undefined): Promise<number> {
  const io: Io = { out, err, env, stdin, ...(ask ? { ask } : {}) };
  const [cmd, ...rest] = argv;
  try {
    // Only before `--`: after it the words belong to a command the user asked `smsai check` to run (`check -- node --version`).
    const dd = argv.indexOf("--");
    if (cmd === "--version" || (dd < 0 ? argv : argv.slice(0, dd)).includes("--version")) {
      out(packageVersion());
      return 0;
    }
    if (cmd === "help" && rest[0] === "setup") {
      out(SETUP_HELP);
      return 0;
    }
    if (!cmd || cmd === "--help" || cmd === "-h" || cmd === "help") {
      out(USAGE);
      return cmd ? 0 : 2;
    }
    const handler = COMMANDS[cmd];
    if (!handler) {
      err(`error: unknown command "${cmd}"\n${USAGE}`);
      return 2;
    }
    if (rest.includes("--help") || rest.includes("-h")) {
      out(cmd === "setup" || cmd === "init" ? SETUP_HELP : USAGE);
      return 0;
    }
    return await handler(rest, io);
  } catch (e) {
    if (e instanceof UsageError) err(`error: ${e.message}`);
    else if (e instanceof JsonFileError || e instanceof ConfigError) err(`error: ${e.message}`);
    else err(`error: ${(e as Error).message}`);
    return 2;
  }
}

/**
 * True when `script` (process.argv[1]) is this module. npm installs the command as a symlink (node_modules/.bin/smsai,
 * <prefix>/bin/smsai) while Node reports the module under its real path, so the paths are compared after resolving
 * symlinks. Comparing them as written made every npm-installed `smsai` exit silently (1.0.0-beta.1 to beta.4).
 */
export function isEntryPoint(script: string | undefined, moduleUrl: string): boolean {
  if (!script) return false;
  const real = (p: string): string => { try { return realpathSync(p); } catch { return resolve(p); } };
  return real(script) === real(fileURLToPath(moduleUrl));
}

const invokedDirectly = isEntryPoint(process.argv[1], import.meta.url);
if (invokedDirectly) process.exitCode = await main(process.argv.slice(2));
