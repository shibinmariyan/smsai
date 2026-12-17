# M3 — Usage report, budgets, estimates, pricing: choices

Approved by the user on 2026-12-16 ("M3 is approved", repeated "approved M3" after the bugs and governance-gates rows were added): all M3 choices in this file up to that date.

Slice of M3 ("Token monitoring and governance"): `plan.md` section 9 (items 1 to 5), R7, R28 (tokens). Code in `src/usage/`
and `src/commands/usage.ts`. M1 already reads Claude Code's records, attributes by time window and prices tokens; this slice adds
budgets, fallback limits, the per-stage report, estimates, and real prices.

## Choices not stated in `plan.md`

"Choice" means the plan is silent and the smallest reversible option was taken.

| Item | Choice | Basis |
|---|---|---|
| Budget unit | Absolute token counts: `warn_tokens` and `pause_tokens`, in `smsai.json` `budgets` under `run`, `stages.<stage>`, `agents.<agent>` | Plan: "each with a warning threshold and a pause threshold"; it gives no unit. Choice: absolute numbers need no percentage base |
| Nesting | Run, stage and agent budgets are checked independently against their own totals (an agent's total is across the run); no parent-child arithmetic | Plan says "nested ... run, then stage, then agent". Choice: the smallest reading; nesting by arithmetic can come later |
| What counts as a token | Input + output + cache read + cache write, every known category; a total with an unknown category is shown as "at least" | Plan: retried and refused calls count; categories do not overlap. Choice: the sum of all categories, the conservative reading |
| Default budgets | None. No `budgets` entry means nothing is enforced and the report says so | Plan: values "from M1 runs (not guessed)" for approval dialogs; no budget figures anywhere. Open: needs real runs |
| Pause | `checkBudgets` returns a decision (`ok`, `warn`, `pause`), report lines and audit events (`budget.warning`, `budget.pause`); `usage report` exits 1 on pause | Plan: pause keeps the run resumable and asks the user; the runner owns that, so this slice only reports |
| Overshoot | `used - pause_tokens` when positive | Plan: "the report says by how much" |
| Fallback limits | `budgets.fallback`: `agent_starts_per_stage`, `fix_rounds_per_finding`, `minutes_per_stage`; used only when the host has no usage records; each pauses when the count is past its limit; no warning level | Plan item 3 names the three limits and "all configurable". Choice: no warning level, since the plan gives none for them; no default values |
| Counting the fallback | Agent starts = attempts of the stage in `attempts.json`; fix rounds = `routes` with the same review and finding; minutes = now minus start of a stage row that is "in progress" | Choice: the data the runner already writes; no new state |
| Stage attribution | A request belongs to a stage row if its timestamp is between the row's `started` and `finished` (or now). Parallel rows overlap, so rows are not additive; requests outside every row are shown separately | M1's `attributeUsage` attributes by time; the tracker has start and finish per row |
| Largest context | Largest input + cache read + cache write of one request in the row | Plan item 8: show "the largest context each stage reached" where the host reports it |
| History estimate | Median to 90th percentile (nearest rank) of finished stage rows' `tokens` in each run's `state.json`, same stage and task tier; model tier is matched only when both sides record it | Plan item 4. Choice: `state.json` is the one record that exists for every run |
| Cost in an estimate | A cost range only when every sample has a cost, taken from `<run>/usage.json` (a snapshot written by `usage report --write`); otherwise tokens only | The host's records can be cleaned up, so the snapshot keeps the cost; a partial set would understate it |
| Uncalibrated estimate | `ceil(characters / 4) x default turns + default output tokens`, one figure, labelled uncalibrated; no per-stage defaults means "no estimate" | Plan item 4 formula. The defaults ("per-stage defaults in config") do not exist yet, so the CLI does not use this path; the function is ready |
| Snapshot file | `<run>/usage.json`, schema 1, derived data | Choice: needed for the cost rule above |
| Pricing source | `templates/pricing.json` version 2: standard global API rates copied from `https://platform.claude.com/docs/en/about-claude/pricing` on 2026-12-16 | Rule: prices only from official sources, cited in each entry |
| Pricing keys | One entry per model id (`claude-opus-5-5`, `claude-sonnet-5-5`, ...), replacing the three family placeholders | The page lists different prices within one family (for example Opus 4.1 versus 5.5), so a family key would be wrong |
| Model ids | Derived from the listed model names (dots become dashes). Not on the page itself; they match ids seen in the local `claude-api` skill | Unverified mapping, stated in each `source`. Fable 5, Mythos and retired models are left out |
| Cache write rate | The 5-minute rate; 1-hour writes cost more, so a cost can be understated where they are used | The records carry one write count, not the duration. Noted in the table's `note` |
| Prices check | All 13 priced entries matched the official pricing page on 2026-12-16 (independent check by a separate agent; no mismatches) | Review |
| Haiku 5.5 | Listed with no price | The page prices it by prompt length (over 100,000 tokens costs more); the table cannot say so, so the cost is "incomplete" rather than wrong |
| Dated ids | `findPrice` matches a dated id (`-YYYYMMDD`) to its entry; any other suffix does not match | Without this, an unlisted `claude-opus-5-6` would take `claude-opus-5`'s price |
| Command | `smsai usage` (unchanged), `usage report --run <id> [--write] [--export]`, `usage estimate --tier <tier>` | Plan item 5: a summary and JSONL export. `--export` prints one JSON line per stage row |

## Policy slice (committed 80be693)

| Item | Choice | Basis |
|---|---|---|
| Decision order | Core protections, then any deny from any layer, then allows (a project allow only with this user's approval), then default deny; organisation denies are the floor | Plan section 8 item 11 |
| Chat-added record | `.smsai/governance.json` (layer, id, hash, who, when); project layer `.smsai/policy.json`; rules in `.smsai/rules/<ID>.md` | Plan item 12 requires the record, names no file |
| `policy add` | Denies apply on approval; each allow becomes a request `R-<8 hex>` (hash of section, list, value) that works for a user only with their own approval (`approve request`) | Plan line 760 |
| `policy remove` | Removing a deny records a removal request (loosening, per-user approval; the deny stays in force until then); removing an allow applies at once | Plan line 760 ("treated the same way"); first version removed denies at once and was corrected in review |
| Rule format | `schema` 1, `id`, `owner`, `version`; optional `title`, `roles`, `stages`, `triggers`; under 3,000 estimated tokens, no secrets; hash-pinned add | No format in the plan; same pattern as `skill add` |
| Database reads | Policy module only: SELECT, EXPLAIN and schema listing; read-only profiles; production reads need the user's own flag | Plan section on database reads; the `db-read` command is not built |
| Open | Policy schema has only the allow and deny lists (protected paths, required stages, budgets, branch rules have no shape in the plan); multi-layer `policy check`; secret-scan user rules; dependency check | Remaining M3 work. The wiring is done (next section) |

## Not done in this slice

- Putting estimates in the work plan (the Lead's plan view) and the comparison in the final report.
- Budget entries in the policy schema with a required `reason`, and "lowered budget" policy layers (plan section 8 item on policies).
- Other hosts' usage records (Codex and the rest).

## Wiring (done)

`smsai rule`, `policy add|remove|requests|explain` and `usage report|estimate` are dispatched from `src/cli.ts` (the old `usage` handler in `misc.ts` is removed; plain `usage` is unchanged and lives in `usage.ts`). The runner reads the policy, rules, budgets and usage records through hooks on the runner context (`policyLayers`, `loadRules`, `budgets`, `usageRecords`), which `runnerContext()` fills; a context built without them (unit tests) enforces nothing.

| Item | Choice | Basis |
|---|---|---|
| `approve request <R-id> --hash <h>` | Finds the request among the project's allow entries and the recorded removal requests; refuses on an unknown id, a hash that is not the request's hash, or a request never shown at that hash; writes `{subject:"request", ref, sha256}` and an `approval.record` event. `ApprovalQuery.subject` gains `"request"` | `requestApproved` reads exactly that record; "shown" is the pattern of `approve plan` and `approve assumption` |
| What counts as shown | `approval-view <R-id>` shows one request and records it. `approval-view <policy.json>` records each allow of the file (the request id and hash `policy add` will create). A rule file is shown with `ruleView` and records nothing | Plan names no view for requests. Choice: the user can look at the file before `policy add`, or at the request after it. A rule is added through the host dialog with its hash (`rule add`), so no "shown" record is used |
| Rule or document | An existing `.md` path that parses as a rule is shown as a rule; any other path or id is shown as a document, as before | A rule is Markdown like a document; the rule parser decides. Choice |
| `--grant` | The unbuilt `approve R-12 --grant` branch is removed; `--grant` is now an unknown option | It said "not built yet"; `approve request` replaces it. Choice |
| Policy hash at run start | `policy.hash` event with the sha256 of the layers (organisation, pack, project) and the ids of the rules that may load | Plan section 8 item 11 ("policy hash at run start"); `policyHash` |
| Rules given to an agent | `stage start` returns `rules` (id, path, sha256): the rules with status `ok` that `ruleApplies` for the agent, the stage and the task's request text; the ids go in the `attempt.issue` event. Path triggers are not matched (the runner has no list of the paths a task will touch) | Task text; the agent id is the role. Open: path triggers |
| Rule roles and stages | The roles and stages recorded by `rule add` (after `--role`/`--stage` and role resolution), with the triggers parsed from the file | `rule add` records what the user approved |
| Budget check points | After an accepted handoff (also on the recovery path) and before an attempt is issued | Task statement; plan: "after each step" |
| Pause | Before an attempt: the stage is refused with `run.paused.budget`, the row is parked as waiting and the task goes to "waiting for user". After a step: the handoff stays accepted, the message becomes `run.paused.budget` and carries the step's own message in `accepted`; the task goes to "waiting for user" | Plan: pause keeps the run resumable and asks the user. The accepted step is not undone |
| Continuing | There is no "continue anyway" command. The user raises the budget in `smsai.json` (or aborts); the next `stage start` checks again and moves the task back | Smallest option; the plan names no override. Open: whether a one-off override is wanted |
| Warning | `run.budget-warning` is returned as `budgetNote` on `stage start` and `handoff check`; the run continues. `budget.warning` events are written at each check that is over the warning level | Plan: warning threshold |
| Fallback count | At the pre-attempt check the count includes the start about to happen | `checkBudgets` documents this |
| Invalid budgets | A `budgets` entry that does not parse pauses the run with the error in the message; `smsai doctor` reports it as a stop under `[budgets]` | "A bad one fails loudly" (R4); ignoring it would mean no budget silently |
| Records not read | Only the host's records are read at each check (`readClaudeCodeUsage` on the project); a host with none gets the fallback limits | M3 usage choices above |
| Host settings | Ask list: `rule add`, `rule remove`, `policy add`, `policy remove`, `approve` were already P6 protected commands (so already on the ask list). Added to the runner allow list: `usage report`, `usage estimate`, `rule list`, `policy requests` (`policy explain` was there) | Read-only commands; `usage report --write` writes `<run>/usage.json` and budget events through the runner, as the other runner commands do |
| Shared loaders | `loadOrgPolicy`, `loadPackPolicy`, `budgetsOf` moved to `commands/common.ts` so the runner context and the commands read the same layers | No duplicate readers |
| Lead card | Entries for `run.paused.budget` and `run.budget-warning`; a line under Approvals for rules and policy; the stage start line mentions the rule files and the budget note | Content tests require an entry for every message |

Not done: path triggers for rules; an override for a paused run; the usage report in the final report and estimates in the work plan (above); nesting of budgets.

## Bugs slice (committed da51e00)

| Item | Choice | Basis |
|---|---|---|
| Ledger | Status and history are also kept in `.smsai/bugs.json`; `reconcileBugs` refuses a hand-edited status or history line (detective, like the IMPL check). An unknown bug file is adopted only at status new with one history line; otherwise the user runs `bug adopt` | Plan: statuses change only on runner events; nothing else could detect an agent's edit |
| User-only events | triage, cannot reproduce, duplicate (`--of`), won't fix, reopen | Plan line 262 "(the user only)": the stricter reading, covering all three closing statuses |
| Runner events | reproduced, fix started, fixed (commit), verified (QA clearance), closed (merge) | Plan line 262 |
| Transitions not in the plan | reproduced and cannot reproduce from triaged or reopened; reopen from fixed, verified, closed, cannot reproduce, won't fix; a fix task only from triaged, reproduced, in progress, reopened | Smallest set consistent with line 262 |
| Task link | `.smsai/bug-tasks.json`, not the bug file (no local task id in a committed file); the bug tier is proposed in the plan | Plan section 3 (ids) |
| Security bugs | `.smsai/reports/bugs/` unless `reports.security = "repo"` | Plan "Security bugs follow `reports.security`"; the setting is read raw until it is in the schema |
| Open (done, see "Wiring of the bugs and gates slices") | CLI, host lists, runner hooks, `BUG.md` fields, deny for agent `git merge`/`rebase`/`pull`, `detectCollisions` caller | Done in the wiring slice below |

## Governance gates slice (src/gates)

| Item | Choice | Basis |
|---|---|---|
| Secret-scan user rules | `.smsai/secret-rules.json` `{schema:1, patterns:[{id, pattern, reason}]}`; add only, never loosen built-ins; patterns capped (length 200, no nested repetition, no empty match, at most 50, skipped on lines over 2,000 chars) because Node has no regex timeout | Plan "add, never remove"; the caps are a choice |
| False positives | An approval `secret-false-positive` pinned to file, line and the finding's value hash; a changed line is scanned again; a secret file (P1) cannot be marked | Plan: a false positive is the user's decision |
| Rule of two (R56) | Untrusted input = web/fetch/browser or MCP tools; private data = read, search, shell, db-read; state change = write, edit, shell | Tool names from `templates/config/agents.json` |
| Untrusted block (R57) | `wrapUntrusted` wraps fetched or MCP text and defangs a closing tag inside it; no detector of planted instructions (agents record flags) | Plan R57 |
| Approvals never shown (R58) | `unseenApprovals` and `unseenDocumentApprovals` report an approval with no matching view, or one made before its view | Plan R58 |
| Dependency check (R60) | Install commands are parsed; a package must be in the approved design, exist, and match an exact version (npm, pip, go); a failed lookup refuses ("unverifiable"); look-alike names are flagged, not refused | Plan R60 and section 8 item 19 |
| **Unsourced** | The popular-package seed list and the lookup commands' output parsing were written from general knowledge and tested only on canned output. Both are labelled in the code; probe them against the real tools before relying on them | Never-fabricate rule |
| Open (done, see "Wiring of the bugs and gates slices") | Policy check, run start, commit gate, `approve secret`, flags view, unseen approvals | Done in the wiring slice below; the dependency check is not wired (the runner never sees agent install commands) |
| Still open | No advisory (vulnerability) source, since the plan names none; composer and gem have no lookup | Unchanged |

## Wiring of the bugs and gates slices (done)

| Item | Choice | Basis |
|---|---|---|
| CLI | `smsai bug` is dispatched from `src/cli.ts`, with usage lines; `approve secret <file:line> --hash` is a new branch of `approve` | Task; R36, R22 |
| Host lists | Runner allow list: `smsai bug new`, `show`, `list`, `check`, `fix`. Ask list (P6 samples in `core-protections.ts`, so the policy check refuses an allow for them too): `smsai bug event`, `set`, `adopt` | Plan section 3 (the Lead and QA/Security file bugs; statuses, priority and acceptance are the user's) |
| R37 | Generated host deny rules `Bash(git merge:*)`, `Bash(git rebase:*)`, `Bash(git pull:*)` (`GIT_DENIED`). They were already P4 protected commands, so no allow entry could cover them | Plan section 3 "Merge conflicts are led by the user", core protection P4, R37. Limit: Claude Code's prefix match does not see `git -C <dir> merge`; with `defaultMode: dontAsk` any command not allowed is denied anyway |
| Bug hooks | `src/run/bug-hooks.ts`. reproduced: a bug-tier `test-spec` handoff with outcome `done` that cites at least one `smsai check` run that exited non-zero (not timed out, not a failed start, not the secret scan). fix-started: `stage start implementation` on a bug-tier task (refused with `stage.refused.bug-not-reproduced` when the bug is not reproduced or already in progress). fixed: after the commit, with links. verified: the QA pass that records the clearance. closed: `task --merged` | Plan line 262 and 268 (R31, R47). Choice: the code cannot tell that the test failed "for the reason the report gives"; that stays the Lead's and the user's reading of the QA handoff |
| Hook refusals | A hook whose bug is not in the status the event needs is skipped when the bug is already at the event's status (a stage started again, a recovered commit). Otherwise `fix-started` refuses the stage, and the others (after the step happened) return a `bugNote` (`bug.event-refused`) and log `bug.event-refused`. A test-spec with no failing run returns `bug.not-reproduced` | An accepted step is never undone (same rule as the budget pause) |
| Links | `fixed` records `branch` (task branch name) and the ids of the run's LLD, IMPL, QA and test-spec documents (comma-joined when several) | `setBugLinks` takes ids and paths only |
| Ledger check | `reconcileBugs` at every accepted handoff (before it is accepted: `handoff.rejected.bugs`), before the commit (`commit.refused.bugs`) and in `doctor` (stop). Agent-filed `new` bugs are adopted by it | Task; R36 |
| Clearance exclusions | `clearanceExclusions` also leaves out `<docs>bugs/BUG-*.md` | The runner changes bug statuses after the tree is staged (`verified` at the clearance, `fixed` at the commit), which would otherwise show as an unstaged change or a changed tree. Same footing as the SEC and QA reports; `reconcileBugs` guards the files instead |
| `.smsai` files | `.smsai/.gitignore` also lists `/bug-tasks.json` (a local task id may not be in a committed file). `secret-rules.json`, `bugs.json`, `governance.json`, `popular-packages.json` are not ignored: the user decides what to commit | Plan section 3 (ids). All of them are under the existing protected area `.smsai` (agents' Edit/Write deny, sandbox `denyWrite`, commit gate refuses staged `.smsai/` paths), so no new protected path was needed |
| BUG.md | The template gains `suggested_owner`, `filed_by`, `security` (the fields `createBug` writes) | Task |
| Rule of two | `smsai policy check` runs `checkRuleOfTwo` on `.smsai/agents.json` (when it exists) and adds a finding with rule `policy.rule-of-two` per agent. No tool grants from the policy are read: the policy file has no list of tools | R56. A project policy cannot grant tools today; if it could, pass them as `grants` |
| Secret rules | `RunnerContext.secrets` (`SecretSupport`: load, marks, shown). Loaded at `run start` (a bad file refuses: `run.refused.secret-rules`), at the commit (same message), in the trivial gates, in `check --secret-scan` (refused with a usage-style message) and in `doctor` | R22; the file is "add, never loosen" |
| False-positive marks | The commit refusal, the trivial gate and `check --secret-scan` print `if this is not a secret, run: smsai approve secret <file:line> --hash <h>` for each open finding and record it as shown (`falsePositiveViews` + `recordShown`, once per view). `approve secret` needs that view and writes `{subject: "secret-false-positive", ref: file:line, sha256}`. Marks are computed from the approvals by a first scan of the added lines, then passed as `falsePositives` | Plan: a false positive is the user's decision; the pinned hash voids it when the line changes |
| Flags | The flags the user is asked to acknowledge are listed with `describeFlags` (control characters removed, location check) in the refusal of `handoff check` and in `approval-view flags` | R57 |
| Unseen approvals | `RunnerContext.unseenApprovals`, checked in `withRunner` right after `checkIntegrity`: `unseenApprovals` over the approvals file and `unseenDocumentApprovals` over the documents; a hit stops with `integrity.stopped.approvals`. `doctor` reports the same (source `approvals`, so `--verify-approvals` includes it) | R58 |
| R39 | `doctor` calls `detectCollisions` with the documents the base branch added since the fork (`src/git/base-docs.ts`: merge-base, diff, show; the base is the confirmed base branch; committed mode only). It reports; nothing renumbers. The commit gate does not compare ids | The plan says "the newer document is renumbered after the user confirms" but defines no command, so none was invented. Proposal: `smsai doc renumber <id> --hash` on the ask list, calling `renumberDocument` |
| Dependency check (R60) | **Not wired.** Agents run install commands through the host's Bash tool, so the runner never sees them: the only commands the runner runs are the confirmed project commands (`smsai check`), and the plan has the install itself on the host's ask list (the user's dialog). A runner hook would be an invented one | Proposal: (a) `smsai dependency check -- <install command>` that the Lead or developer must run before asking for the install (plan: "before any install, the runner checks"), which loads the approved TDD/LLD texts, the project's dependencies and `spawnLookup` and records the report; and (b) a host `PreToolUse` hook for Bash install commands that calls it, which is host-specific and needs a decision. `checkDependencies` needs only those inputs |
| Messages | New catalog ids: `run.refused.secret-rules`, `stage.refused.bug-not-reproduced`, `handoff.rejected.bugs`, `bug.event-refused`, `bug.not-reproduced`, `commit.refused.bugs`, `integrity.stopped.approvals`. Each has a Lead card entry, and the card says how the Lead files bugs | R2 content tests |

Not done: the dependency check (above); a renumber command; commit-gate comparison of document ids; policy grants of tools to the rule of two; a probe of the secret-rules and dependency lookups against real tools (unchanged from the gates slice).


## R60 and R39

| Item | Choice | Basis |
|---|---|---|
| `smsai dependency check [--run <id>] -- <install command>` | `src/commands/dependency.ts`. Design texts are the bodies of the TDD and LLD documents the active run produced or took as inputs that pass `gateDocument` (approved, hash matches, not stale); none without an active run, so every new name is then refused as not in the design. Lookup is `spawnLookup`. Exit 0 when nothing is refused, 1 with `formatDependencyReport` lines when refused; look-alike flags are printed with a line telling the Lead to show them to the user and the Security Reviewer. Nothing is recorded or installed. `Bash(smsai dependency check:*)` is on the runner allow list | Plan R60 and section 8 item 19 ("before any install, the runner checks"); the command is read-only, so it is not a decision command |
| Host enforcement | Generated `.claude/hooks/smsai-dependency-check.mjs` (role `generated`, so it is in `generated.lock`) plus a `hooks.PreToolUse` settings entry (`matcher: "Bash"`) added through the same entry mechanism. The script finds installs in a command line (npm/pnpm/yarn/bun add or install, pip install, `python -m pip install`, uv add, cargo add, dotnet add package, go get; also inside `sh -c`, and after `&&`, `;`, `|`), runs `smsai dependency check`, and exits 2 when it refuses. Fails closed: unreadable hook input, an install it cannot split into words, command substitution around an install, or the runner failing to start all block | Task. Choice: fail closed follows the plan's rule that a control that cannot decide refuses |
| **UNVERIFIED** | The hook format (settings key and shape, command line on stdin as `tool_input.command`, `$CLAUDE_PROJECT_DIR`, exit code 2 blocking with stderr shown to the model) is not in `m0/FINDINGS.md` or the probe plan; it comes from general knowledge of the host. Probe K-04 (`node m0/probes/claude-code.mjs --hooks`, row in `m0/probe-plan.md`) tests exactly those points. Until K-04 passes, nothing may claim the hook enforces the check. The script itself is tested with a stand-in runner (`dependency.test.ts`), which shows its logic, not the host's behaviour | Never-fabricate rule; probe-before-claim rule |
| Limits | Look-alike flags on a passing install reach the user only as hook stderr (whether the host shows it is part of K-04); the reliable path is the Lead running the command first. A shell trick the script does not parse (a script file that installs, `eval`, a variable holding the verb) is not seen; the host's ask list and sandbox still apply | Honest limit; the install is also a host dialog (plan section 8 item 19) |
| R39 at the commit | `commitTask` runs `detectCollisions` with `baseAddedDocs` (base: `--base`, else the confirmed base branch; committed mode only; skipped when the base does not exist locally) after the stale-document and bug checks and before the trace gate. Any collision refuses with `commit.refused.id-collision` (count, first id, what happens to it) and one problem per collision. Nothing is renumbered | Plan R39 ("the commit gate reports each"); same comparison as `doctor`. Renumbering still needs a user-confirmed command that the plan does not define (proposal in the wiring slice above is unchanged) |
| Messages | New catalog id `commit.refused.id-collision`, with its Lead card entry (relay, never renumber or move a document) | R2 content tests |
| CLI line needed (cli.ts is not mine) | Import `import { dependency } from "./commands/dependency.ts";`, add `dependency` to the dispatch table next to `bug`, and the usage line `  dependency check [--run <id>] -- <install command>     (before any package install: named in the approved design, exists, no look-alike; exit 1 refuses)` | Task |

## R5 and R10 (personal data; versions and `smsai upgrade`)

Code: `src/gates/personal-data.ts`, `src/run/personal.ts`; `src/upgrade/` (`semver.ts`, `schemas.ts`, `check.ts`, `plan.ts`), `src/commands/upgrade.ts`.

### R5, personal data (plan section 8 item 15 "Personal data")

| Item | Choice | Basis |
|---|---|---|
| Class | A warning, never a refusal: no finding fails a gate, a commit or a handoff | Plan: "also warns, without blocking" |
| Shapes | E-mail addresses; phone numbers (`+` international form of 8 to 15 digits, and `ddd-ddd-dddd` / `(ddd) ddd-dddd`); card numbers (13 to 19 digits, optional single space or dash between groups of two or more digits, Luhn-valid); national ids from `.smsai/personal-data.json` | Plan names these four. The exact regexes are a choice |
| Card extras | All-identical digit strings are not flagged | Choice: they pass Luhn and are never a card. Open: about 1 in 10 random 13-digit-plus numbers (millisecond timestamps, ids) also pass Luhn, and the plan asks for nothing more, so they warn |
| Not people | `git@host`, `ssh@`, and addresses whose last label is a file extension (`icon@2x.png`) are skipped | Choice: cuts the commonest false warnings; no domain exemption (`example.com` still warns, because the plan's own test seeds a fake address) |
| National ids | `.smsai/personal-data.json` `{schema:1, national_ids:[{id, pattern, reason}]}`, same caps as secret rules (200 chars, 20 formats, no nested repetition, no empty match). A bad file gives no formats and is not fatal | Plan: "national id formats the project configures"; no file shape given. A warning class does not stop on a bad file, unlike the secret rules |
| Output | File, line and kind only. No hash either: a hash of an e-mail address can be guessed | Plan: "giving file and line only" |
| Scope | Changed files under the docs folder (or `docs/`), test fixtures (a `fixtures`, `__fixtures__`, `testdata`, `test-data`, `__snapshots__`, `mocks`, `seeds`, `samples` folder; `*.fixture.*`, `*-fixture.*`), and handoffs | Plan: "changed files under `docs/`, test fixtures and handoffs". Fixture name patterns are a choice |
| Handoff check | At each accepted handoff the record file, its sibling `.md` body (same name) and the step's in-scope changed paths are scanned. The step is accepted; the result carries `personalDataNote` (`handoff.personal-data`), an audit event `personal-data.warning` (count and first place) and `personal_data` in the run ledger | Plan: handoffs. The runner has no other place the body is read; the sibling `.md` is the convention the tests use |
| Security Reviewer pass | `smsai check --secret-scan` adds a "personal data warning" block (file, line, kind) for staged in-scope files to its log; the exit code is unchanged | Plan puts the check beside the secret scan, "again before the commit" |
| Final report | "Open risks" lists each place: kind, file, line, stage and attempt | Plan: reports |
| Commit gate | **Not wired.** `src/run/commit.ts` and `src/gates/commit-gate.ts` were not mine to edit in this change; the staged check run above covers the commit's tree, and `commit-gate.ts` could return `personalData` beside `findings` | Ownership. Open |
| Phones | Only the two shapes above; other national formats do not warn | Plan says "common" shapes. Open |

### R10, versions and `smsai upgrade` (plan section 7 "Versioning and upgrades")

What existed: `smsai.json` has `schema`, `smsai_version` and `requires` (setup wrote them, nothing read `requires`); every JSON file has `"schema": 1`; `generated.lock` has `schema: 1`; run state and ledger had no version; `smsai upgrade` was only on the ask list.

| Item | Choice | Basis |
|---|---|---|
| Run record | `attempts.json` (the ledger) gains `started_with {smsai_version, schemas}` at run start, and `migrated_to` after a migration. Optional: runs from before have neither and are not stopped | Plan "A run records the SMSAI version and schemas it started with". The ledger is the runner's own file; `state.json` (in `src/core`) is left alone |
| Schema registry | `src/upgrade/schemas.ts`: `smsai.json`, `generated.lock`, `tasks.json`, `governance.json`, `bugs.json` (project) and run `state.json`, `attempts.json`, each current 1, oldest 1. The real migration list is empty (no schema has changed); the engine takes an injected registry and the tests use one | Plan: "an integer per file type". Handoffs, approvals, facts and the other `schema: 1` files are not registered yet. Open |
| Where it runs | `withRunner` (so every runner command), before the integrity check: refuse on a bad version before anything is read as damage | Plan: "the runner refuses". `withRunnerUnchecked` is not checked |
| Messages | `version.refused.requires`, `version.refused.upgrade-needed`, `version.refused.schema-newer`, `version.stopped.major-run`, each with a Lead card entry | R2 content tests |
| Requires excludes the installed SMSAI | Refuse, naming the range and the version that wrote the project. If the installed one is newer, the message is "run smsai upgrade" instead | Plan R10 test |
| Package newer than the project | Refuse until `smsai upgrade` when the installed version is a minor or major step ahead of `smsai_version`; a patch step runs | Plan: files are "older" only for minor and major ("Patch: ... no file change a user must act on") |
| Newer schema | Refuse, naming `smsai_version` of the writer (the run's `started_with` for a run file) as the version to install | Plan: "refused with the version to install" |
| Minor or patch after upgrade | At the next runner call, inside the call after the pending mark, the active run's files are migrated forward and `migrated_to` is written; the sealed copy then matches. Audit event `run.migrate` | Plan "migrating its state at the next runner call" |
| Major | The run stops (`version.stopped.major-run`): finish it on the old version or abort it. `smsai abort` is allowed through the stop (`withRunner(..., {abortsRun: true})`), so the plan's second way out works from the new version | Plan |
| 0.x versions | Compared as ordinary semver (0.1 to 0.2 is a minor step, 0 to 1 a major one). A pre-release is before its release | Plan has no 0.x rule. Choice |
| `smsai upgrade` | Without `--hash`: prints the view and writes nothing. With `--hash <view hash>`: applies that exact view (refused when the view changed). Not a `withRunner` command | Plan: "Before the dialog it shows, without a model". `smsai approval-view` has no upgrade subject; both forms start with `smsai upgrade` and so both reach the ask list. Open: `approval-view upgrade` would keep the view off the dialog |
| View | Version change and kind, `requires` before and after, each project file to migrate (schema from to), host files and settings regenerated with the line diff (`sync --dry-run`), the pack policy changes marked, user items that will not load, and the run in progress | Plan R10 |
| Tightening or loosening | From the host settings entries that sync would change: `permissions.allow` added or `deny`/`ask` removed = loosening; `allow` removed or `deny`/`ask` added = tightening; any other entry = "other" (not classified, the diff is shown) | No earlier copy of the pack policy is kept, so the change is read from the generated entries the lock already records. Loosening is marked "needs your approval like any loosening", which the dialog gives |
| Backups | `.smsai/backup/<recorded version>/`: `smsai.json`, `generated.lock` and every migrated file (git-ignored already) | Plan: "a copy of every file it migrates"; the directory version is the one being left (choice) |
| `requires` | Set to `>=<installed>,<next major>` by the upgrade only; the same form `smsai setup` writes | Plan "raised only by an upgrade, never by a sync" |
| Downgrade | Refused: install the recorded version or later | Plan: "never downgrades" |
| User items | A user skill (`.smsai/skills/project/*/SKILL.md`) or rule (`.smsai/rules/*.md`) whose front matter `requires_smsai` excludes the installed version is listed in the view as not loaded | Plan "User-added items". **Not enforced**: the loaders (`src/hosts/claude-code/skills.ts`, run-start `user_skills`) do not read `requires_smsai` yet, and the final report does not name them; those files were not mine. Open. Policy files are not checked either |
| Teammates | A teammate on an older SMSAI gets `version.refused.requires` ("needs SMSAI >=2.3, you have 2.2.4"); `requires` is in the committed `smsai.json` | Plan: "the plan's mechanism" |
| Open | `smsai doctor` does not report version problems; `smsai approve` and the other runner commands on a stopped major run are refused (only abort passes); `smsai upgrade --json` prints the same view | To decide |

| Review | Open after R5/R10: personal data is flagged at handoff acceptance and in the final report, not yet as a warning at `smsai commit`; `requires_smsai` on skills, rules and policies is shown in the upgrade view only (loaders do not refuse an incompatible item); `doctor` does not report version problems; timestamps of 13+ digits can pass Luhn and warn | Next wave |
