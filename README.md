# SMSAI

A governed software engineering workflow for the coding agent you already use. One change goes from request to one
reviewed, tested local commit, through a plan you approve, quality gates run by a program (not by a model's promise)
and an audit trail of every step. Local-first; nothing is pushed for you.

You ask for a change. A Lead agent plans it and asks for your approval. Specialist agents design, implement, review
security and test it. A runner (`smsai`) records every step, runs the checks and refuses what the rules do not allow.
You end up with one commit on a task branch and a PR description, which you push and open yourself. Nothing is ever
pushed, deployed or published for you.

> **Status: beta.** Betas of `1.0.0` are on npm as `@smsai/cli` (`npm i -g @smsai/cli@beta`; the command is `smsai`) for Claude Code,
> Codex and OpenCode; the stable `1.0.0` comes next. GitHub Copilot follows in `1.1.0`; Cursor, Gemini CLI and Antigravity in later `1.x` releases. What each host
> has been verified to do is in [`m0/FINDINGS.md`](https://github.com/shibinmariyan/smsai/blob/dev/m0/FINDINGS.md) (on the `dev` branch); the full plan is in [`plan.md`](https://github.com/shibinmariyan/smsai/blob/dev/plan.md).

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

The cost is more model calls per change (more stages; not yet measured), and a few minutes of setup. For one-line
fixes and exploration, use your host alone. How strongly each host holds these rules is in the table below.

## Hosts

| Host | Enforcement | Verified so far |
|---|---|---|
| Claude Code | enforced: permission rules, sandbox, the runner outside the sandbox | probes and real-model smoke runs |
| OpenCode | partly enforced: per-agent rules, but no sandbox for what an allowed command does | probes; real-model smoke passed on the JS sample (Python pending) |
| Codex | partly enforced: a sandbox profile for the whole session (a role cannot narrow it); per-agent write paths checked by the runner | probes; real-model smoke passed on the JS and Python samples (Codex 0.179) |
| GitHub Copilot CLI (preview, planned for 1.1) | enforced once your user settings hold SMSAI's sandbox policy: hook rules per agent, sandbox | probes; adapter loads in Copilot 1.0.124; not yet run end to end with a model. `setup` adds it only with `--preview-host copilot` |
| Cursor, Gemini CLI, Antigravity | planned for later 1.x releases | — |

`smsai doctor` states each host's level for your project and machine, and every run's report repeats it.

## Requirements

- Node.js 22.18 or newer.
- Git.
- Linux or macOS. On Linux, `bwrap` (bubblewrap) for the check sandbox. macOS support is written but has not been run
  on a Mac yet. On Windows, checks run without a sandbox and say so.
- One of the hosts above, signed in with your own account. SMSAI never handles your model provider's credentials.

## Install

From npm (the package is `@smsai/cli`; the command it installs is `smsai`):

```sh
npm i -g @smsai/cli@beta     # until 1.0.0; then npm i -g @smsai/cli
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
smsai setup --hosts claude-code --consent-instructions   # or opencode, codex, copilot; several with commas
smsai init --scan                                         # proposes the project's facts (stack, commands, folders)
smsai init --confirm --hash <the hash init --scan printed>
smsai sync
smsai doctor
```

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
  and on Linux inside the runner's own sandbox, with no network unless you allowed it for that command.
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

## Licence

[Apache-2.0](LICENSE).
