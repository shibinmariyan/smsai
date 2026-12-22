# SMSAI

A local-first team of AI agents that takes one software change from request to one reviewed, tested local commit,
inside the agentic coding tool you already use.

You ask for a change. A Lead agent plans it and asks for your approval. Specialist agents design, implement, review
security and test it. A runner (`smsai`) records every step, runs the checks and refuses what the rules do not allow.
You end up with one commit on a task branch and a PR description, which you push and open yourself. Nothing is ever
pushed, deployed or published for you.

> **Status: pre-release (2.0.0 not yet tagged).** What each host has been verified to do, and how, is in
> [`m0/FINDINGS.md`](m0/FINDINGS.md). The full plan is in [`plan.md`](plan.md).

## Hosts

| Host | Enforcement | Verified so far |
|---|---|---|
| Claude Code | enforced: permission rules, sandbox, the runner outside the sandbox | probes and real-model smoke runs |
| OpenCode | partly enforced: per-agent rules, but no sandbox for what an allowed command does | probes; real-model smoke in progress |
| Codex | partly enforced: a sandbox profile for the whole session (a role cannot narrow it); per-agent write paths checked by the runner | probes; adapter loads in Codex 0.175; not yet run end to end with a model |
| GitHub Copilot CLI | enforced once your user settings hold SMSAI's sandbox policy: hook rules per agent, sandbox | probes; adapter loads in Copilot 1.0.124; not yet run end to end with a model |
| Cursor, Gemini CLI, Antigravity | planned (M5) | — |

`smsai doctor` states each host's level for your project and machine, and every run's report repeats it.

## Requirements

- Node.js 22.18 or newer.
- Git.
- Linux or macOS. On Linux, `bwrap` (bubblewrap) for the check sandbox. macOS support is written but has not been run
  on a Mac yet. On Windows, checks run without a sandbox and say so.
- One of the hosts above, signed in with your own account. SMSAI never handles your model provider's credentials.

## Install

The package is not on npm yet. From a clone:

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
