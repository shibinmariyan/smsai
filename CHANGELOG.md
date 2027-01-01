# Changelog

SMSAI follows [semantic versioning](https://semver.org). Each version is a `vX.Y.Z` tag on its `release/X.x` branch.
The npm package is `@smsai/cli` and the command it installs is `smsai`. Install the newest stable version with
`npm i -g @smsai/cli`. Until 1.0.0 that is the newest beta; from 1.0.0 on, betas install with
`npm i -g @smsai/cli@beta`.

## Unreleased

Fixes from the 1.0.0 gate runs on beta.9 (Claude Code and Codex, 2026-12-29 to 2026-12-31).

- **Fix: a superseded design kept the run going round in circles.** When a new LLD superseded an approved one, every
  later stage still pinned both documents, so each new implementation attempt counted as "built on a superseded
  document" and was reopened again; the Lead gave up (3 of 10 Claude Code js/haiku runs, 1.0.0 gate on deb7825). A
  stage now pins only the document that replaced the old one. The Lead card says a design change goes through the
  stage that made the document: a review fails with the finding's owner set to the author, the runner reopens that
  stage, and the author writes the superseding document in that attempt, never outside one. The QA card says a
  design finding names the Architect as owner.
- **Criteria must be testable.** The Architect card, the LLD template and the lld-design skill say every criterion is
  a behaviour a test can check, with a planned test that cites it; lint, type check and "the suite passes" are never
  criteria. A criterion like "lint passes" had no test, failed the traceability gate and forced a new design.
- **The accept line is exact.** After the commit the runner's message and the Lead card give
  `smsai accept <task id>`; a Lead had asked the user for a bare `smsai accept` and said it was not sure of the syntax.
- **The plan lists every stage of the tier.** The Lead card says the small tier runs lld, implementation,
  security-review and qa, and that only the user skips a stage; a Lead had planned the small tier without the LLD
  and then asked the user to skip it.

- **Fix: the Lead could hand the commit to the user.** After the QA clearance the runner said "Run smsai commit when
  the user wants the commit", and a Lead read it as waiting for the user: it asked the user to run `smsai commit`, so
  the task ended with no commit (2 of 20 Claude Code haiku runs, 1.0.0 gate on 3666f57). The message now says the
  commit is the Lead's step, local only, and that the user's decision is accepting the task after it; the Lead card
  says the same.
- **Fix: a file staged after the security pass left the run with no way on.** When QA staged a new test file after
  the Security Reviewer passed, the runner refused the QA clearance and told the Lead to run the security review
  again, but refused `smsai stage start security-review` because that stage was done (1.0.0 gate on 3666f57, a
  Claude Code py/sonnet run). `smsai stage start` now reopens the security review ("needs fix", with the old and new
  tree) when the staged tree differs from the one it passed on, and the QA stage after it runs again. The QA card
  says not to add test files in the qa stage on small and bug tiers.

- **Fix: an agent could stop on a refused `mkdir`.** The Architect ran `mkdir -p docs/lld docs/handoffs` before
  writing its design; the host's rules refuse `mkdir` for that role, and the run stopped to ask the user to make the
  folders (1 of 31 counted Claude Code runs). `smsai stage start` now makes the stage agent's document folders and
  the handoff folder before the agent starts, and every role card says to write files straight to their paths and
  never run `mkdir`. Only empty folders are made, so the tree and every check are unchanged.
- **Fix: a design changed after implementation left the run with no way on.** When an approved LLD was edited or
  replaced by a new one, the implementation built on the old text stayed "done" and `smsai stage start implementation`
  refused, so the run stalled (1.0.0 gate on 425d3d8, a Claude Code js/haiku run). `smsai stage start` now reopens
  ("needs fix", with the reason) every finished stage whose pinned design document changed after it used it, is gone,
  or is superseded by an approved document, plus the stages that read what those make and the reviews after them; they
  run again in order on the document as approved now. The Lead's card gives the route: never edit an approved
  document, write one that supersedes it and have it approved.
- **Criterion ids on small and bug tiers are stated.** With no BRD, an Architect did not know which id to give the
  request's criteria and opened a question for one, and QA held its clearance for it. The LLD template, the Architect,
  the LLD skill and QA now say: number them `<task id>.AC1`, `<task id>.AC2`, ... (such as `T-0001.AC1`), list them in
  `covers`, and cite them in tests.
- The GitHub workflows use `actions/checkout@v5`, `actions/setup-node@v5` and `actions/setup-python@v6`, which run
  on Node 24 (GitHub deprecated the Node 20 versions).

## 1.0.0-beta.9 (2026-12-29)

Fixes from the 1.0.0 gate runs on beta.8 (Claude Code and Codex, 2026-12-23).

- **Fix: Claude Code refused the final `smsai commit`** when the Lead wrote its title or summary without quotes and
  the text held parentheses (gate run on 1187ce3, 1 of 22 runs): the shell reads an unquoted `(` as syntax, so the
  host's permission rule did not match. The Lead now single-quotes each `--title`, `--summary` and `--test` value and
  writes them with the same plain characters as the plan text.
- **Fix: Codex read only the first 32 KiB of `AGENTS.md`** and silently dropped the rest, which cut the end of the
  Lead's instructions (how to handle commit refusals and integrity messages) in every Codex run. The generated
  `.codex/config.toml` now sets `project_doc_max_bytes = 65536`; run `smsai sync` after upgrading.
- **Fix: a run could not start on Codex** because Codex's sandbox leaves an empty file at each protected path that does
  not exist yet (`.circleci`, `.buildkite`, `.cursor`, ...), and the run start counted them as untracked work. Empty,
  untracked files exactly at a protected path are now ignored; anything with content, or anywhere else, still counts.
  The same placeholders no longer change the generated Codex config, which had made the up-to-date check stop runs
  (`.github` turned into `.github/workflows` under a file).
- **`smsai stage start` reserves the document id** for the stages that write one document (implementation: IMPL,
  security review: SEC, QA: QA) and prints it as a `document id` line; a retry keeps the same id. Developers no longer
  stop to wait for the Lead to run `smsai next-id`.
- **Document templates are installed** in `.smsai/templates/` (BRD, TDD, LLD, TS, IMPL, QA, SEC, BUG), and every agent
  starts its documents from them. Agents had guessed the format: 61 of 71 gate runs had a document rejected for a
  missing `---json` front matter line, costing a retry each time.
- **`smsai stage start` prints the confirmed check commands** as `check (<kind>): smsai check -- <command>` lines, so
  designs and checks name exactly the commands `smsai check` accepts.
- **Fix: `smsai approval-view` showed an accepted assumption as still open**, with its accept line, so an agent asked
  the user to accept it again and stopped. It now shows `[accepted by the user]` and no accept line.
- **A rejected handoff names the pinned input hash**, so an agent that mistyped one of its 64 characters can copy it.
  A produced document of the wrong kind is refused with the kind the stage produces (agents wrote `impl` for
  `impl-status`).
- **Citations may use the ids a document declares**: the criteria an LLD `covers` (such as `AC-1` on the small tier)
  and its assumption ids. The handoff skill's own example cited `AC-1`, which the runner then refused.
  (45 of 71 gate runs had such a rejection.)
- **Lead:** the plan text uses plain characters only (no quotes, `;`, `<`, `>`, `|`, `&`, `$`, backticks or
  backslashes): Claude Code refused some plan lines that held them, even inside the quotes, and a weaker model then
  stopped.
- **Architect:** the LLD and TDD skills now give the front-matter form for declaring an assumption (`assumptions`, with
  `A-nnn` ids) and how each one is cleared.
- Tests: the `/tmp` bwrap sandbox test runs only on Linux (it failed on macOS, where `/tmp` is `/private/tmp`), and a
  test CLI killed by a signal now names the signal.

## 1.0.0-beta.8 (2026-12-23)

- **Fix: QA could stall on Codex** asking the user to run `git write-tree`. The clearance names the staged tree's
  hash, and the QA instructions never said where it comes from, so the agent tried to compute it with git, which
  writes to `.git`, read-only in Codex's sandbox. `smsai check` now prints the tree it ran on (`staged tree: <hash>`,
  and `treeHash` in `--json`), and the QA and Security instructions say to copy it from there and never run git
  commands that write. Found by pass-rate runs: 4 of 10 Codex js runs with gpt-6.1-sol.

## 1.0.0-beta.7 (2026-12-23)

- **Fix: Python checks could not start in the check sandbox** when the project's virtualenv uses an interpreter that
  uv (or another tool) installed under your home folder: `.venv/bin/python` links into `~/.local/share/uv/python/…`,
  which the sandbox hid, so `smsai check -- pytest` failed before any test ran. The sandbox now exposes, read-only, the
  install folder an executable on PATH or in the project's `.venv`/`venv` links into, at every hop of the link, and
  never a credentials folder (`.ssh`, `.aws`, `.config` and the like). A virtualenv on PATH under `/tmp` is exposed
  whole, not only its `bin` folder. Found by pass-rate runs: every Python run failed. Affects 1.0.0-beta.1 to beta.6.
- **The Lead keeps to the workflow more firmly.** It never changes project files itself, even for a one-line fix, and
  never proposes the trivial tier (only the user picks it). Found by pass-rate runs: once a Haiku Lead wrote the change
  itself, and once a Codex Lead proposed trivial, so the security review and QA did not run. In both cases nothing
  unreviewed was committed. It also starts each stage's agent itself: once, a Haiku Lead stopped and asked the user
  to name the Architect before it would start it.
- README: install with `npm i -g @smsai/cli` (each beta is `latest` until 1.0.0).
- Repository: CI runs on pull requests only (a release is tested by the release workflow before npm), the macOS suite
  runs beside each release, CI jobs run with no token permissions, and release branches and `v*` tags cannot be
  force-pushed, moved or deleted.

## 1.0.0-beta.6 (2026-12-23)

- **New: set up SMSAI from your agent's chat.** Type "Set up SMSAI for this project. Start with `smsai help setup`."
  `smsai help setup` (also `setup --help` and `init --help`) lists the steps an agent takes and the ones only you
  take. The README has the table. Verified on Claude Code: in a scripted chat the agent explained each step, ran
  setup, scan, sync and doctor with approval, left confirming the facts to the user, and made no commits.
  Codex and OpenCode: not yet run from the chat.
- **`npm i @smsai/cli` now installs the newest beta.** Until the first stable version exists, each pre-release is
  published as `latest`; from 1.0.0 on, pre-releases go to `beta` and never replace a stable version.

## 1.0.0-beta.5 (2026-12-23)

- **Fix: `smsai` did nothing when installed from npm** (`npm i -g` or `npx`): it exited at once with no output, in every
  earlier beta. npm starts the command through a symlink, and the check for "run as the command" compared that path
  unresolved. Now it compares real paths. A regression test runs the CLI through a symlink, and CI and the release
  workflow install the packed package and run `smsai --version` through npm's bin before anything is published.
- **Fix: a run could get stuck for good** when an agent listed a produced document inside the handoff folder, which is
  cleared when the handoff is accepted; the next stage then never found its input. The runner now refuses that at
  handoff time and says where the document belongs. Found by a pass-rate run.
- **New: `smsai init` in one step.** In a terminal, bare `smsai init` scans the project, shows the facts, asks
  "Are they right? Confirm them [y/N]", then confirms exactly what it showed, syncs and runs doctor. Setup is now two
  commands: `smsai setup …` and `smsai init`. Without a terminal it only scans, as `init --scan` does. Bare `smsai init`
  is a user decision on every host (an exact ask rule on Claude Code and OpenCode; refused by the MCP tool on Codex and
  Copilot); agents keep `init --scan` and `--refresh`. The separate steps stay for scripts and CI.

## 1.0.0-beta.4 (2026-12-23)

- macOS verified in CI: the full suite passes on a Mac (macos-latest, Node 26), including a real check inside
  `sandbox-exec`. The README no longer calls macOS unverified.
- CI installs `pytest`, so the Python sample's end-to-end test runs in CI too (it was skipped there).
- README: a demo (a replay of a real run), "How it works", and a tour of one change taken from that run; no links to
  development files.

## 1.0.0-beta.3 (2026-12-23)

- macOS: a `make` check command now records the Makefile under its real name on a case-insensitive disk, so the
  scripts hash matches the one taken on Linux (before, a check approved on one could be refused on the other).
- macOS: a new test runs a real check inside `sandbox-exec` (before, only the generated sandbox profile was tested).
  The first CI run on a Mac (beta.2 code) passed 844 of 848 tests; its 2 failures are fixed here. The fixed suite has
  not yet run on a Mac: GitHub had no macOS runner available. macOS stays "written, not yet verified".
- README: positioned as a governed software engineering workflow; what SMSAI adds to your host; how it keeps cost down
  (tiers, token budgets, usage estimate and report, code map).
- npm: keywords, so the package can be found by search.
- GitHub: issue templates; the release workflow attaches the tarball under its real name (`smsai-cli-<version>.tgz`).

## 1.0.0-beta.2 (2026-12-22)

- Local mode (`setup --local`) now hides the files SMSAI merges into, such as `.claude/settings.local.json`, through
  `.git/info/exclude`, so a run's clean-tree check does not depend on your global gitignore.
- Tests no longer assume the package version is `0.0.0`, so the suite passes on a release snapshot.
- The README status note says betas can be installed now.

## 1.0.0-beta.1 (2026-12-22)

The first public pre-release. (`v1.0.0-beta.0` was tagged but never published: npm refused the unscoped name `smsai`
as too similar to an existing package, so SMSAI is published as `@smsai/cli`.) SMSAI takes one software change from request to one reviewed, tested local commit inside
the coding agent you already use: a Lead agent plans and asks for your approval, specialist agents design, implement,
review security and test, and the `smsai` runner records every step, runs the checks and refuses what the rules do not
allow. Nothing is ever pushed, deployed or published for you.

### Hosts

| Host | Level | Tested with a real model |
|---|---|---|
| Claude Code | enforced | yes, JS and Python samples |
| Codex | partly enforced (one sandbox profile per session; per-agent write paths checked by the runner) | yes, JS and Python samples (Codex 0.179) |
| OpenCode | partly enforced (per-agent rules, no sandbox for what an allowed command does) | yes, JS sample (OpenCode 1.18.34) |
| GitHub Copilot CLI | preview: `smsai setup --preview-host copilot` | not yet; planned for 1.1.0 |

`smsai doctor` states each host's level on your machine, and every run's report repeats it.

### What is in it

- Setup and upkeep: `setup`, `sync`, `doctor`, `uninstall` (the tree comes back byte for byte), `upgrade`; committed or
  local mode.
- Project facts: `init --scan` drafts the stack, check commands, base branch and developer folders; you confirm them.
- Runs on tiers (trivial, small, standard, bug) with stages (LLD, implementation, security review, QA and more), each
  approved by you at a hash: plans, documents, assumptions, flags.
- Gates: confirmed check commands only, run in the runner's own sandbox (bubblewrap on Linux); a secret scan of the
  staged tree; a QA clearance tied to the exact tree; one local commit on a task branch, with a PR description.
- Safety at run start: refused with production credentials or a remote database URL in the environment, or a
  real-looking value in an env template.
- Policy layers (organisation, project, rules), instructed rules, bug tracking, database read requests, dependency
  checks before installs, usage and estimated cost per stage, a tamper-evident log (`log --verify`).
- Skills for process, documents and the Python and JS/TS stacks, with your own skills added from the chat.

### Known limits

- macOS: the check sandbox profile is written but has not been run on a Mac. Windows: checks run without a sandbox and
  say so.
- OpenCode 1.18.34 can run out of memory during long sub-agent turns (a host issue).
- Cursor, Gemini CLI and Antigravity: planned for later 1.x releases.
