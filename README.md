# SMSAI

A governed software engineering workflow for the coding agent you already use (Claude Code, Codex or OpenCode).

You ask for a change. SMSAI plans it, waits for your approval, has it designed, implemented, security-reviewed and
tested by separate agents, and leaves **one commit on a task branch** for you to push. A program, not the model, runs
the checks and refuses what the rules do not allow. Nothing is ever pushed, deployed or published for you.

![A recorded SMSAI run in Claude Code: plan, approval, stages, commit](https://raw.githubusercontent.com/shibinmariyan/smsai/main/docs/demo.gif)

<sub>A replay of a real run (Claude Code 2.1.339, Haiku, a small JavaScript project). Every line is the run's own
output, in order; long replies are cut.</sub>

> **Status: beta.** `npm i -g @smsai/cli`. Claude Code, Codex and OpenCode are supported now; GitHub Copilot
> comes in `1.1.0`, Cursor, Gemini CLI and Antigravity in later `1.x` releases.

## How it works

1. **You ask** for a change in your coding agent, in plain words.
2. **The Lead plans it**: the stages, the agent for each, a size tier and a token estimate.
3. **You approve the plan** with one command in your own terminal. The approval is tied to a hash of the plan you saw,
   so a "yes" typed in the chat (by the model, or by text hidden in a repository file) does not count.
4. **Specialist agents do the work**: design, implementation, security review, QA. Each may write only its own paths.
   The runner (`smsai`) runs your test and lint commands itself and records every step.
5. **You get one commit** on a task branch, a PR description and a final report. You push and open the PR.

## A tour of one change

This is the run in the demo above, step by step. The quotes are the agents' and the runner's own words, shortened.

**1. Set up the project once.** `smsai setup` writes the agents and the host's rules; `smsai init` proposes the
project's facts without a model (the run in the demo used the separate scan and confirm steps):

```text
$ smsai init --scan
  stack: JavaScript (from package.json)
  lint command: npm run lint (from package.json)
  test command: npm run test (from package.json)
  developer write folder: src/** (from src/index.js ...)
```

You confirm them at `smsai init`'s prompt. From then on, agents run only the commands you confirmed.

**2. Ask.** In Claude Code: *"Add a greet(name) function to the project that returns the string 'hello <name>', with a
unit test."*

**3. The Lead proposes a plan** and shows the runner's approval view, unchanged:

```text
Work plan for T-0001 (proposed tier: small)
Stages that run:
1. lld - owner: Architect - one LLD for the change. Estimate: about 15k tokens, about 0.05 USD.
2. implementation - owner: Developer 1 - adds greet and its unit test, runs npm test and npm run lint.
3. security-review - owner: Security Reviewer - reviews the change.
4. qa - owner: QA Engineer - runs the checks and the new test, then clears or rejects.
Stages skipped (not in the small tier, and not needed for a one-function change): requirements, tdd, ...
```

**4. You approve it** in your terminal: `smsai approve plan T-0001 --hash 95eb4387… --tier small`. The Architect then
writes a short design (LLD), which you approve the same way.

**5. The rules catch a mistake.** In this run the Lead sent the Security Reviewer's report to the wrong folder. The
write was refused, nothing was written, and the Lead stopped instead of working around it:

> "The security review is blocked, and the mistake is mine. I gave the Security Reviewer the report path
> `docs/sec/SEC-000001.md`, but its role card puts security reports in `docs/security/`. The write was refused, so
> nothing was written. … I have not widened anything, and I have not retried."

Told to continue, it reran the review with the right path. The review passed.

**6. QA clears the exact tree, and the runner commits it:**

> "Security review: passed … QA: passed. All four acceptance criteria are met, with `npm run test` (2 of 2) and
> `npm run lint` passing on the staged tree. … Commit `bfdf4d2` on branch
> `smsai/T-0001-add-a-greet-name-function-to-src-index`. … nothing has been pushed."

**7. You accept**: `smsai accept T-0001`. The commit holds the code, the test, and the design, security and QA
documents. `smsai log --verify` checks the run's record (60 entries, each chained to the last): *"chain intact"*.

On this run, Claude Code reported $0.27 for the whole task on Haiku. One run is an example, not a benchmark.

## What SMSAI adds to your coding agent

| | Your host alone | With SMSAI |
|---|---|---|
| Plan | When you ask for one | Always first, with a size tier; you approve it in your terminal, tied to a hash of the plan |
| Roles | One agent, or subagents you define | Lead, Analyst, Architect, Developers, Security Reviewer, QA Engineer and others, each limited to its own paths |
| Security review | When you ask for one | On every task above the trivial tier |
| Tests | When the model runs them | Your confirmed check commands, run by the runner in a cleared environment |
| Commit | Whenever the model commits | One commit on a task branch, after QA clears that exact tree |
| Push, deploy, publish | If your rules allow it | Never by an agent |
| Record | The chat transcript | Every step and decision, hash-chained (`smsai log --verify`) |

The cost is more model calls per change (more stages) and a few minutes of setup; how much more has not been measured
yet. **For one-line fixes and exploration, use your host alone.** How strongly each host holds these rules is in the
table below.

## Hosts

| Host | Enforcement | Verified so far |
|---|---|---|
| Claude Code | enforced: permission rules, sandbox, the runner outside the sandbox | probes and real-model smoke runs |
| OpenCode | partly enforced: per-agent rules, but no sandbox for what an allowed command does | probes; real-model smoke runs on 2026-12-22 and 2026-12-24 (OpenCode 1.18.34, its free model `big-pickle`): 3 of 4 passed (JS 2 of 2, Python 1 of 2). Not part of the 1.0.0 pass-rate gate |
| Codex | partly enforced: a sandbox profile for the whole session (a role cannot narrow it); per-agent write paths checked by the runner | probes; real-model smoke passed on the JS and Python samples (Codex 0.179) |
| GitHub Copilot CLI (preview, planned for 1.1) | enforced once your user settings hold SMSAI's sandbox policy: hook rules per agent, sandbox | probes; adapter loads in Copilot 1.0.124; not yet run end to end with a model. `setup` adds it only with `--preview-host copilot` |
| Cursor, Gemini CLI, Antigravity | planned for later 1.x releases | — |

`smsai doctor` states each host's level for your project and machine, and every run's report repeats it.

## Requirements

- Node.js 22.18 or newer.
- Git.
- Linux or macOS. On Linux, `bwrap` (bubblewrap) for the check sandbox; on macOS, the built-in `sandbox-exec`. The
  test suite, including a real sandboxed check, passes on both in CI. On Windows, checks run without a sandbox and
  say so.
- One of the hosts above, signed in with your own account. SMSAI never handles your model provider's credentials.

## Install

From npm (the package is `@smsai/cli`; the command it installs is `smsai`):

```sh
npm i -g @smsai/cli         # the newest beta until 1.0.0; from then on the newest stable version
smsai --version
```

Or from a clone:

```sh
npm ci
npm run build
npm link          # puts `smsai` on your PATH
```

## Set up a project

```sh
cd your-project
smsai setup --hosts claude-code --consent-instructions   # or opencode, codex; several with commas
smsai init                                                # scans, shows the facts, asks you to confirm, then finishes setup
```

`smsai init` shows what it found (stack, test and lint commands, the folders developer agents may write) and asks
"Are they right? Confirm them [y/N]". These facts decide what counts as your checks, so only you confirm them: the
question appears only in a real terminal, and the host rules SMSAI writes treat bare `smsai init` as your decision. In scripts and CI use
the steps it combines: `smsai init --scan`, `smsai init --confirm --hash <hash>`, `smsai sync`, `smsai doctor`.

- `--consent-instructions` lets setup wire the Lead into your host's instruction file (`CLAUDE.md`, `AGENTS.md`, or
  OpenCode's default agent). Without it, setup writes nothing there and tells you so.
- `--mode local` keeps every SMSAI file out of git (through `.git/info/exclude`) instead of committing them.
- `smsai setup --dry-run` shows every file and settings entry before anything is written. SMSAI never overwrites a
  file it did not create. `smsai uninstall` removes exactly what setup wrote.

Per host, the things only you can do:

- **Codex**: trust the project in your Codex config (`[projects."<path>"] trust_level = "trusted"`, or accept
  Codex's prompt). `.codex/config.toml` holds this machine's absolute paths, so it is never committed: each teammate
  runs `smsai sync`.
- **GitHub Copilot CLI**: Copilot takes its sandbox policy only from your user settings. `smsai setup
  --consent-user-settings` adds SMSAI's policy to `~/.copilot/settings.json`. It adds to your lists and removes
  nothing. With it, **every MCP server you have runs outside Copilot's sandbox**, because Copilot has no per-server
  setting. Trust the project folder when Copilot asks.
- **OpenCode**: nothing extra. Doctor reads the configuration OpenCode actually resolves, so your global settings count.

### Or set it up from your agent's chat

After installing `smsai`, open your coding agent in the project and type:

```text
Set up SMSAI for this project. Start with `smsai help setup`.
```

SMSAI is new, so the agent learns the steps from `smsai help setup`; naming it saves the agent from guessing. The
agent explains each change before making it. The host asks you to approve each command, and you can always run the
same command in a terminal instead.

| Step | Who does it |
|---|---|
| `smsai setup --dry-run --hosts <host>`: show what would change | the agent |
| `smsai setup --hosts <host> --consent-instructions`: write the files | the agent, after you approve |
| Restart the agent session so the host loads SMSAI's agents | you |
| `smsai init --scan`: find the stack, checks, base branch, write folders | the agent |
| Confirm the facts: `smsai init` in your terminal, or the scan's `smsai init --confirm --hash <hash>` approved in the host's dialog | you, never the agent |
| `smsai sync` and `smsai doctor`: finish and check the setup | the agent, after you approve `sync` |
| Trust the project (Codex), add the sandbox policy to user settings (Copilot) | you |
| Commit the setup files and the confirmed facts | you |

Verified on Claude Code with a scripted user who approves only these steps. In that run the agent finished the setup
in 10 turns, never ran `smsai init` or confirmed the facts itself, and made no commits. On Codex and OpenCode the same
steps apply but have not yet been run from the chat.

## Use it

Open your host in the project and ask for a change, for example "add a greet(name) function with a unit test". The
Lead proposes a plan and a tier. Then you:

- **approve**: `smsai approve plan <task> --hash <sha256> --tier <tier>`. The Lead prints the exact line. You run it
  in your own terminal, because agents are never allowed to make your decisions.
- **follow**: `smsai status`, `smsai log`, `smsai usage report --run <id>`.
- **accept**: `smsai accept <task>` once QA has cleared the change, then push the branch yourself.

`smsai help` lists every command.

## Keeping cost and effort down

- **The team fits the task.** The Lead proposes a tier and you approve it: `trivial` runs one developer and the
  runner's gates; `small` adds a low-level design, security review and QA; `bug` starts from a failing reproduction
  test; only `standard` and `large` run the full team (requirements, design, database, infrastructure).
- **Token budgets.** Add a `budgets` key to `smsai.json` with `warn_tokens` and `pause_tokens` for the whole run, a
  stage or an agent. The runner checks after each step and pauses the run at a limit (soft caps: a step in progress
  can overshoot). Nothing is limited unless you configure it.
- **Know the cost before and after.** `smsai usage estimate --tier <tier>` before a task; `smsai usage report --run <id>`
  after it, per stage.
- **Agents read a map, not the whole repository.** `smsai init --scan` builds a code map without a model, and
  `smsai init --refresh` updates only what changed; agents pass work through handoffs instead of re-reading everything.

## What the rules cover

- Agents write only the paths their stage allows. `.smsai/`, git internals, CI files and host settings are never
  writable.
- Check commands (tests, linters) are the ones you confirmed at `init --confirm`. They run with a cleared environment,
  and on Linux and macOS inside the runner's own sandbox, with no network unless you allowed it for that command.
- Every decision is recorded with a hash of what you saw. `smsai log --verify` checks the record chain.

## Secrets and templates

- Agents may not read or write secret files: `.env*`, keys and certificates, cloud and tool credentials, the hosts'
  own login files, shell history. How strongly this holds depends on the host (see the table above).
- Environment templates (`.env.example`, `.env.sample`, `.env.template`, `.env.dist`) stay readable, so agents can
  keep them up to date. **Put only placeholders in them** (`changeme`, `<your-api-key>`, an empty value or a
  local-only default). Real values go in `.env` or a secret store. Anything an agent reads is sent to your model
  provider.
- Before a run starts, the built-in secret scan checks every template. A template with a real-looking value is denied
  to agents until you replace the value or mark it a false positive. You see the file and line, never the value.
- A run does not start while production credentials or database URLs are in the environment.

## Support and security

The 1.x line gets security fixes for one year from the day 1.0.0 is released. Report a vulnerability privately
through the repository's Security tab; [SECURITY.md](SECURITY.md) has the terms and what counts.

## Licence

[Apache-2.0](LICENSE).
