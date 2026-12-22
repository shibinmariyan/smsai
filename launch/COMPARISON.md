# Your coding agent with and without SMSAI (DRAFT, not published)

Status: draft for the maintainer. Part 1 is a comparison of what each setup does, taken from the README and the probe
findings (`m0/FINDINGS.md`). Part 2 has **no numbers yet**: nothing has been measured, and no number may be added
until the runs below exist.

## Part 1: what changes (verified features, no performance claims)

Claude Code, Codex and OpenCode are each capable agents with their own permission rules (and, for Claude Code and
Codex, a sandbox). You can build much of what SMSAI does yourself on any of them. SMSAI's offer is that it is already built, the same on every project, and
checked by a program instead of by the model's good behaviour.

| | The host alone (default setup) | The host with SMSAI |
|---|---|---|
| Who plans | The model, when asked | A Lead agent always plans first and proposes a size tier |
| Approval of the plan | A "yes" in the chat | `smsai approve plan <task> --hash <sha256>` in your own terminal; the runner refuses an approval for a plan it never showed you, or for a changed plan |
| Roles | One agent, or subagents you define | Lead, Analyst, Architect, Developers, Infra Engineer, Security Reviewer, QA Engineer and others, each with its own allowed paths |
| What an agent may write | What your permission rules allow | Only the paths its stage allows; `.smsai/`, git internals, CI files and host settings never |
| Security review | When you ask for one | A Security Reviewer stage on every task above the trivial tier (small, bug, standard, large) |
| Tests | When the model runs them | The check commands you confirmed at `init --confirm`, run by the runner with a cleared environment, in its own sandbox on Linux, no network unless allowed |
| Secrets | Your deny rules, if you wrote them | Deny rules for `.env*`, keys, cloud credentials, host logins and shell history, written by setup; a secret scan of env templates before each run; refuses to start with production credentials in the environment |
| Commit | Whenever the model commits | One commit on a task branch, only after QA clears the exact tree and the security review passed on the same tree (trivial tier: the runner's gates only) |
| Push, deploy, publish | Possible if your rules allow it | Never by an agent; you push and open the PR |
| Record | The chat transcript | Every step and decision recorded with a hash of what you saw; `smsai log --verify` checks the chain |
| Cost of all this | — | More model calls per change (more stages); the exact overhead is not measured yet (Part 2) |
| Setup | None | `smsai setup`, `init --scan`, `init --confirm`, `sync` (a few minutes); `smsai uninstall` removes it |

### What SMSAI can enforce depends on the host

| Host | Alone | With SMSAI |
|---|---|---|
| Claude Code | Permission rules, sandbox, subagents with their own tool lists | **Enforced**: per-agent rules and the sandbox are written by setup; the runner runs outside the sandbox |
| Codex | Sandbox profiles and approval modes for the session | **Partly enforced**: one sandbox profile for the whole session (a role cannot narrow it); the runner checks each agent's write paths; the runner is reached through `smsai mcp`, outside Codex's sandbox |
| OpenCode | Per-agent permissions; no OS sandbox | **Partly enforced**: per-agent rules hold; what an allowed command does is not sandboxed; the runner checks paths and gates |
| GitHub Copilot CLI (preview) | Hooks, sandbox from user settings | Enforced once your user settings hold SMSAI's policy; not yet run end to end with a model |

On every host the runner's own gates are the same: plan approval by hash, confirmed check commands, the commit gate,
the record chain. What differs is how strongly the host stops an agent from acting outside them.

Where SMSAI is the wrong tool: one-line fixes, exploration and prototypes, where the plan-approve-review-test cycle
costs more than it saves.

## Part 2: measured comparison (NOT RUN; needs the maintainer's decision)

Nothing below has been run. Proposed method, fixed before any run (working rule 6):

- **Tasks:** the same 3 tasks on each sample project (JS and Python): a small feature, a bug fix with a failing test,
  and a change touching input handling (where a security review matters).
- **Arms:** per host, (A) the host alone, plain prompt "implement X with tests and commit"; (B) the host with SMSAI.
  Same model, same host version, fresh clone per run. Start with Claude Code; Codex and OpenCode once their pass-rate
  runs are planned (OpenCode on free models has usage limits).
- **Runs:** N per task per arm, N fixed before starting (10 gives a rough picture; 20 matches the release gate).
- **Measured per run:** suite passes after the change (yes/no); a planted issue caught (for the input-handling task:
  e.g. an unvalidated path); files changed outside the task's scope; tokens and cost (`smsai usage report` for B,
  the host's usage record for A); wall time; number of user interventions.
- **Reported:** pass counts with a 95% Wilson interval, median tokens and time, every failure listed. No cherry-picking:
  all runs are published.
- **Cost:** 3 tasks x 2 samples x 2 arms x N runs = 120 runs per host at N = 10. Runs on the maintainer's accounts;
  the hosts, models and N are the maintainer's decision.
