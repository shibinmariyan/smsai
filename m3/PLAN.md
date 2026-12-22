# M3 — Usage report, budgets, estimates, pricing: choices

Approved by the user on 2026-12-16 ("M3 is approved", repeated "approved M3" after the bugs and governance-gates rows were added): all M3 choices in this file up to that date.

Slice of M3 ("Token monitoring and governance"): `plan.md` section 9 (items 1 to 5), R7, R28 (tokens). Code in `src/usage/`
and `src/commands/usage.ts`. M1 already reads Claude Code's records, attributes by time window and prices tokens; this slice adds
budgets, fallback limits, the per-stage report, estimates, and real prices.

## Choices not stated in `plan.md`

"Choice" means the plan is silent and the smallest reversible option was taken.

| Item | Choice | Basis |
|---|---|---|
| Budget unit | Absolute token counts: `warn_tokens` and `pause_tokens`, in `smsai.json` `budgets` under `run`, `stages.<stage>`, `agents.<agent>` | Plan: "each with a warning threshold and a pause threshold"; it gives no unit. Choice: absolute numbers need no percentage base. 2026-12-21 (user decision): budget tokens count input, output and cache writes at par and cache reads at `CACHE_READ_WEIGHT` 0.1, rounded up (`budgetTokens`); lines say "budget tokens (cache reads at 0.1)" |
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
| Open | ~~Policy schema has only the allow and deny lists~~ Done: protected, forbidden, required stages, budgets, branch rules and check commands are in the schema (section "db-request and policy kinds", below). Still open: multi-layer `policy check`; secret-scan user rules; dependency check | Remaining M3 work. The wiring is done (next section) |

## Not done in this slice

- ~~Putting estimates in the work plan (the Lead's plan view) and the comparison in the final report.~~ Done in the next wave (below).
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

Not done: path triggers for rules; an override for a paused run; nesting of budgets. (The usage report in the final report and estimates in the work plan are done: see "Next wave".)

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
| **VERIFIED** (K-04) | The hook format (settings key and shape, command line on stdin as `tool_input.command`, `$CLAUDE_PROJECT_DIR`, exit code 2 blocking with stderr shown to the model) is verified on Claude Code 2.1.339 by probe K-04, run by the user on 2026-12-17 (evidence `m0/results/claude-code/2026-12-17-linux-065428`). Checked from host events: `hook_response` exit 2 with the probe's stderr, the blocked call's tool result is an error carrying that text, the other command ran, the hook log shows both commands and the project path. K-04 used a stand-in script in the same format; the real script's logic is tested with a stand-in runner (`dependency.test.ts`) | Probe-before-claim rule, now met |
| Limits | Look-alike flags on a passing install reach the user only as hook stderr (whether the host shows it is part of K-04); the reliable path is the Lead running the command first. A shell trick the script does not parse (a script file that installs, `eval`, a variable holding the verb) is not seen; the host's ask list and sandbox still apply | Honest limit; the install is also a host dialog (plan section 8 item 19) |
| K-04 runs | 2026-12-17: two runs (`m0/results/claude-code/2026-12-17-linux-064706`, `-064725`) judged "no" are **void**: the probe's stand-in hook script did not parse (an unescaped line break), so the hook exited 1 (non-blocking) and logged nothing. Fixed in `5f1aa56` (escaping, `node --check` on every generated fixture, `--include-hook-events`). The real hook parses. The re-run after the fix passed (row above) | The judge measured the probe, not the host |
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
| Card extras | All-identical digit strings are not flagged | Choice: they pass Luhn and are never a card. About 1 in 10 random 13-digit-plus numbers also pass Luhn. 2026-12-22 (user decision): an unseparated 13-digit number starting with 1 (a millisecond timestamp, 2001-09 to 2033-05) is not a card; a prefix table of card networks was rejected (a list to maintain, written from memory). Other long ids still warn |
| Not people | `git@host`, `ssh@`, and addresses whose last label is a file extension (`icon@2x.png`) are skipped | Choice: cuts the commonest false warnings; no domain exemption (`example.com` still warns, because the plan's own test seeds a fake address) |
| National ids | `.smsai/personal-data.json` `{schema:1, national_ids:[{id, pattern, reason}]}`, same caps as secret rules (200 chars, 20 formats, no nested repetition, no empty match). A bad file gives no formats and is not fatal | Plan: "national id formats the project configures"; no file shape given. A warning class does not stop on a bad file, unlike the secret rules |
| Output | File, line and kind only. No hash either: a hash of an e-mail address can be guessed | Plan: "giving file and line only" |
| Scope | Changed files under the docs folder (or `docs/`), test fixtures (a `fixtures`, `__fixtures__`, `testdata`, `test-data`, `__snapshots__`, `mocks`, `seeds`, `samples` folder; `*.fixture.*`, `*-fixture.*`), and handoffs | Plan: "changed files under `docs/`, test fixtures and handoffs". Fixture name patterns are a choice |
| Handoff check | At each accepted handoff the record file, its sibling `.md` body (same name) and the step's in-scope changed paths are scanned. The step is accepted; the result carries `personalDataNote` (`handoff.personal-data`), an audit event `personal-data.warning` (count and first place) and `personal_data` in the run ledger | Plan: handoffs. The runner has no other place the body is read; the sibling `.md` is the convention the tests use |
| Security Reviewer pass | `smsai check --secret-scan` adds a "personal data warning" block (file, line, kind) for staged in-scope files to its log; the exit code is unchanged | Plan puts the check beside the secret scan, "again before the commit" |
| Final report | "Open risks" lists each place: kind, file, line, stage and attempt | Plan: reports |
| Commit gate | **Done in the next wave** (see below): `smsai commit` prints a warning with file and line after the commit is made | Was: not wired for ownership reasons |
| Phones | Only the two shapes above; other national formats do not warn | Plan says "common" shapes. Open |

### R10, versions and `smsai upgrade` (plan section 7 "Versioning and upgrades")

What existed: `smsai.json` has `schema`, `smsai_version` and `requires` (setup wrote them, nothing read `requires`); every JSON file has `"schema": 1`; `generated.lock` has `schema: 1`; run state and ledger had no version; `smsai upgrade` was only on the ask list.

| Item | Choice | Basis |
|---|---|---|
| Run record | `attempts.json` (the ledger) gains `started_with {smsai_version, schemas}` at run start, and `migrated_to` after a migration. Optional: runs from before have neither and are not stopped | Plan "A run records the SMSAI version and schemas it started with". The ledger is the runner's own file; `state.json` (in `src/core`) is left alone |
| Schema registry | `src/upgrade/schemas.ts`: `smsai.json`, `generated.lock`, `tasks.json`, `governance.json`, `bugs.json` (project) and run `state.json`, `attempts.json`, each current 1, oldest 1. The real migration list is empty (no schema has changed); the engine takes an injected registry and the tests use one | Plan: "an integer per file type". 2026-12-21: `facts-confirmed.json`, `views.json` (project) and run `baseline.json` registered (test: "facts-confirmed.json and views.json are registered"). Still not registered, by design or open: the approvals file and the integrity anchor (outside `.smsai/` and the run folder: a new scope), per-attempt handoff records (a type is one fixed path), questions documents (schema in front matter) and user-written rule files (SMSAI never rewrites them) |
| Where it runs | `withRunner` (so every runner command), before the integrity check: refuse on a bad version before anything is read as damage | Plan: "the runner refuses". `withRunnerUnchecked` is not checked |
| Messages | `version.refused.requires`, `version.refused.upgrade-needed`, `version.refused.schema-newer`, `version.stopped.major-run`, each with a Lead card entry | R2 content tests |
| Requires excludes the installed SMSAI | Refuse, naming the range and the version that wrote the project. If the installed one is newer, the message is "run smsai upgrade" instead | Plan R10 test |
| Package newer than the project | Refuse until `smsai upgrade` when the installed version is a minor or major step ahead of `smsai_version`; a patch step runs | Plan: files are "older" only for minor and major ("Patch: ... no file change a user must act on") |
| Newer schema | Refuse, naming `smsai_version` of the writer (the run's `started_with` for a run file) as the version to install | Plan: "refused with the version to install" |
| Minor or patch after upgrade | At the next runner call, inside the call after the pending mark, the active run's files are migrated forward and `migrated_to` is written; the sealed copy then matches. Audit event `run.migrate` | Plan "migrating its state at the next runner call" |
| Major | The run stops (`version.stopped.major-run`): finish it on the old version or abort it. `smsai abort` is allowed through the stop (`withRunner(..., {abortsRun: true})`), so the plan's second way out works from the new version | Plan |
| 0.x versions | Compared as ordinary semver (0.1 to 0.2 is a minor step, 0 to 1 a major one). A pre-release is before its release | Plan has no 0.x rule. Choice |
| `smsai upgrade` | Without `--hash`: prints the view and writes nothing. With `--hash <view hash>`: applies that exact view (refused when the view changed). Not a `withRunner` command | Plan: "Before the dialog it shows, without a model". `smsai approval-view` has no upgrade subject; both forms start with `smsai upgrade` and so both reach the ask list. 2026-12-22: `smsai approval-view upgrade` prints the same view without the dialog (it takes no `--hash`, so it never applies); the Lead card names it under `version.refused.upgrade-needed` |
| View | Version change and kind, `requires` before and after, each project file to migrate (schema from to), host files and settings regenerated with the line diff (`sync --dry-run`), the pack policy changes marked, user items that will not load, and the run in progress | Plan R10 |
| Tightening or loosening | From the host settings entries that sync would change: `permissions.allow` added or `deny`/`ask` removed = loosening; `allow` removed or `deny`/`ask` added = tightening; any other entry = "other" (not classified, the diff is shown) | No earlier copy of the pack policy is kept, so the change is read from the generated entries the lock already records. Loosening is marked "needs your approval like any loosening", which the dialog gives |
| Backups | `.smsai/backup/<recorded version>/`: `smsai.json`, `generated.lock` and every migrated file (git-ignored already) | Plan: "a copy of every file it migrates"; the directory version is the one being left (choice) |
| `requires` | Set to `>=<installed>,<next major>` by the upgrade only; the same form `smsai setup` writes | Plan "raised only by an upgrade, never by a sync" |
| Downgrade | Refused: install the recorded version or later | Plan: "never downgrades" |
| User items | A user skill (`.smsai/skills/project/*/SKILL.md`) or rule (`.smsai/rules/*.md`) whose front matter `requires_smsai` excludes the installed version is listed in the view as not loaded | Plan "User-added items". **Enforced in the next wave** (below): the loaders skip an incompatible skill, rule or policy allow list and the final report names them |
| Teammates | A teammate on an older SMSAI gets `version.refused.requires` ("needs SMSAI >=2.3, you have 2.2.4"); `requires` is in the committed `smsai.json` | Plan: "the plan's mechanism" |
| Open | `smsai doctor` reports version problems since the next wave (below). Still open: `smsai approve` and the other runner commands on a stopped major run are refused (only abort passes); `smsai upgrade --json` prints the same view | To decide |

| Review | Open after R5/R10: personal data warning at `smsai commit`, `requires_smsai` in the loaders and `doctor` version problems are done in the next wave (below); millisecond timestamps are skipped (2026-12-22); other long ids can still pass Luhn and warn | Next wave |

## Gap fixes B

| Item | Choice | Basis |
|---|---|---|
| R4, unreadable file | At handoff, every `changed_paths` entry that exists but fails `access(R_OK)` refuses the handoff (`handoff.rejected.unreadable-file`, names the file); a deleted path is skipped. Every `produced` document must parse (front matter); a parse error refuses, naming the file | Plan R4: "fails safe and is reported, never skipped". The read check is permission-based (`access`), so it does not read large files. Checks live in `src/run/handoff-files.ts` |
| R34, QA tests | A handoff from any agent other than `qa` that lists a path under `<docs>/tests/` or a path an earlier test-spec stage produced is refused (`handoff.rejected.not-owner`) | Plan section on tests: "A change to a QA Engineer test by anyone else is flagged by the runner"; refused rather than flagged (the smaller option, no new approval flow). Tests under `tests/**` outside the docs folder are not covered, because developers write their own unit tests there and the plan gives no way to tell them apart |
| R34, needs design | New outcome `needs-design`, allowed only for agents whose stages include `implementation`. The runner records the row as blocked with reason "needs design: ...", the task goes to `waiting for user` and the message is `handoff.needs-design` | Plan: "stop with status needs design". The plan defines no task status for it, so no new task status or transition was added (a new status would touch `decide.ts` and `status.ts`). Resume and the Architect/user approval of the updated LLD follow the existing blocked path; this is not a separate enforced state |
| R34, IMPL history | After each accepted handoff the runner keeps a copy of each `impl-status` document in the run folder (`impl-history/`). A later handoff whose IMPL body does not start with the earlier body is refused (`handoff.rejected.impl-rewritten`). Front matter may change | Plan: "Rewriting an earlier IMPL entry fails the stage". Append-only is read as "the old body is a prefix of the new one" |
| R47, pre-existing | **Done in the next wave** (below): run-start baseline, recorded per run, and the pre-existing label | Was: not done |
| R61, version claims | The approval view scans the body (not headings, fenced code or lines with a link) for `<Capitalised name> <version>` (such as "React 19"), skipping a stop list of non-products. A claim is sourced when a lockfile or manifest in the project root (list in `src/documents/view.ts`) has a line holding the name followed by the same major version; otherwise it is listed under Assumptions as "undeclared" | Plan R61 test names "lockfile or documentation source" and no detection format. Documentation source is read as a link on the same line. Heuristic: it can miss claims such as "node 22" in lower case and can flag product-like words. Shown only; the user cannot accept it with `smsai approve assumption`, the author declares or sources it |

## Gap fixes C

| R8, abort --discard | `smsai abort <task> --discard` restores the files listed as `changed_paths` in the run's accepted handoffs (the run's "ledger"; there is no separate `ledger.json`), from the run branch's `base_sha`: a file the base has is restored (index and tree), a file it lacks is removed. Refused when no base commit is recorded. Nothing else is touched; the branch and commits stay. Code: `src/run/discard.ts`; only `abortTask` in the engine changed | Plan section 9 item 7. The plan's ledger is read as the changed-file list the handoffs already carry. Files restored are counted in `run.aborted.discarded`; per-file failures are counted, not hidden |
| R48, cancel | `runCheck` handles SIGTERM, SIGINT and SIGHUP while its child runs: it kills the whole process group with SIGKILL, removes its handlers and re-raises the signal so the runner still ends as cancelled; an `exit` hook kills the group too | Plan item 16: "on timeout or cancel the whole process tree is stopped". SIGKILL at once (no grace period) because the runner is already being stopped |
| R48, log size | `smsai status` prints a warning (and `logWarning` in `--json`) when `.smsai/logs` plus `.smsai/reports` pass `budgets.log_size_mb` in `smsai.json` (default 50) | The plan names the limit: "default 50 MB in smsai.json". The key name `log_size_mb` is a choice (the plan gives none); it needs no schema change as `budgets` is free-form. `doctor` is not changed |
| R3, explain read | `decide` answers allow (layer `default`, rule `default-read`) for a read no deny or core protection (P1 secrets) matches | Plan P7: deny by default covers "any change-making action no rule allows"; item 14 and R3: reading the project is never blocked by deny by default. Only `read_paths` changes; commands, writes and domains stay default-deny |
| R21, db-read | `smsai db-read <request-id> --query "..."` (also `--request`): reads `<run>/db-requests/<id>.json`, refuses an unknown request, a differing `--query`, a rejected request or profile (`checkReadRequest`), then runs the profile's client (`sqlite3 -readonly`, `psql` with `PGOPTIONS` read-only and statement timeout, `mysql --init-command` read-only) with a timeout and byte limit, cuts to the row limit, masks the profile's columns, writes `db-results/<id>.csv`, prints only the count and path, and logs `db.read` with the literal-masked query and row count. Profiles are `~/.smsai/db/<name>.json` (`client`, `args`, `env`, `masked_columns`, `read_only`, `production`, `allow_production_reads`). The client is injected (`ClientRunner`); tests use a fake. Code: `src/db/read.ts`, `src/commands/db-read.ts` | Plan section 8 item 15. Request file name and profile JSON shape are choices (plan gives none). The ask-list entry already came from the P6 protected commands. Messages use CLI ids (`db-read.*`) like `policy` does, not the runner catalog |
| R21, request file | Result removal at stage end is called from the engine (next wave). The request file is now created by `smsai db-request` (section "db-request and policy kinds", below) | The plan names no command for creating a request |

## Gap fixes A

| Row | Choice | Basis |
|---|---|---|
| R15, `--version` after `--` | `smsai check -- node --version` printed the SMSAI version because `main` treated `--version` anywhere in the arguments as its own flag; it now looks only before the first `--`. The confirmed-facts hash check in `check` was already right and now takes effect | The test's hand-added command was never reaching `check`; words after `--` belong to the command being run |
| R44, what is compared | The integrity copy outside the project (`integrity.json`) gains `host`: SHA-256 of `.smsai/policy.json` and of `.claude/settings.json` + `settings.local.json`, written at every seal. While a run is active and the copy covers it, a difference stops the call with `integrity.stopped.host`, naming the file; `smsai accept records` takes the new state as the baseline. A kill during a call does not excuse it (only record differences are forgiven) | Plan item 17: "every runner command re-reads the host settings and stops the run"; R44 names policy and a generated permission file. Whole-file hashes, not the rule-by-rule `checkClaudeCodeSettings`, because the user's home settings would make a test or a run depend on files outside the project; a rule-level check stays in `doctor`. Cost: a legitimate `policy add` or `sync` during a run also stops it until the user accepts |
| R45, replay | `approve plan` is refused (`approve.replayed`) when the task's run ledger already has that plan hash, as its start plan or a re-plan | "An approval is used once": the run is the consumer. Before the run starts, approving again (for example with another tier) stays allowed because the tier flow needs it |
| R45, policy bound | A plan or flags view records a stamp (hash of `.smsai/policy.json` and the organisation file); `approve` counts only a view whose stamp equals the current one, and says the policy changed | R45 "approve after a policy change". Only plan and flags views are bound: a request view is itself about the policy file, which would void it |
| R24, run start | `smsai run start` refuses (`run.refused.host-not-enforced`) when the host settings (project, local, user, managed) lack the ask rule for a decision command, allow one, set bypass mode, or the generated settings are missing. Only those rules of `checkClaudeCodeSettings`; sandbox and exclusion findings stay with `doctor` | Plan item 17 "refuse to start if any of these commands is missing from the ask list or on an allow list". Code: `src/commands/prerun.ts`, called from `run start` (the command layer, not the engine) |
| R17, run start | `smsai run start` refuses (`run.refused.org-policy`) when the organisation policy file has any finding in `checkPolicy` (the same check as `policy check`) | R17 plan test "rejected by `smsai policy check` and at run start". The project layer is not checked here: its allows are held as requests and decide nothing |

## Next wave (R47 baseline, R21 removal, R5 at commit, R10 `requires_smsai` and `doctor`, usage in the plan view and report)

Items 1 to 5 built; item 6 is a proposal only.

| Item | Choice | Basis |
|---|---|---|
| R47, when | `runStart` runs the suite once after the task branch exists (made from the base commit on a clean tree) and before the first attempt; written to `<run>/baseline.json` (+ `baseline.log`, last 64 KiB), audit event `baseline.recorded`. Not repeated on a recovered start that already has one or has attempts. `baseline.json` is one of the sealed record files (integrity) | Plan "Baseline": "At run start the runner runs the full suite once on the base commit". The branch step guarantees the tree is the base |
| R47, which command | The context hook `baselineSuite`; the command layer fills it with the first `test` command of the confirmed `facts.json` (its `cwd` if any). No such command: status `no suite` | Plan names no way to pick the suite; facts already hold "the confirmed commands". Smallest: the first |
| R47, statuses | `passed`, `failed`, `timed out`, `not runnable` (could not start, or a command that needs a shell), `no suite`. Run synchronously (`spawnSync`, cleared environment as `smsai check`, 10 min timeout, own process group, killed after the run) | Plan: "not runnable" never "passed". Sync because run start is sync. Limit: a cancel signal during the baseline is not handled the way `runCheck` handles it (R48) |
| R47, "pre-existing" | A later `smsai check` of the same argv that fails (exit non-zero, not timed out, started) while the baseline of that argv failed is labelled pre-existing: in `smsai check` output, in the evidence refusal text (`handoff.rejected.no-evidence`), and in the final report's check list. The final report has a "Baseline suite" section (also `not runnable`, `no suite`, `not recorded`) | Plan: "lists the old ones; it never hides them". A pre-existing failure still does not count as passing evidence |
| R47, granularity | Suite level only: the failing test names are not parsed, so "no new failure" is the exit status of the same command, not a comparison of test names. The log is kept in `baseline.log` for the QA Engineer's report | Plan gives no output format; parsing is stack-specific. Open: per-test comparison |
| R47, test | The todo test is un-todoed and its assertions are unchanged. Its setup now passes the baseline suite (`fixture(..., {baselineSuite})`, the suite being the failing command) for the base-fail case only | The test could not name a base failure without a baseline; the plan's mechanism is the run-start run |
| R21, removal | `removeDbResults(runDir, stage)` runs at the end of every accepted step (`finish`), for the attempt's stage; event `db.results-removed` | Plan item 15.4 "deleted at the end of the stage that requested them". Results of a request with no readable stage are also removed, as `removeDbResults` already does |
| R5, commit | After the commit is made (and on recovery), `smsai commit` prints `personal data (a warning; the commit was made): n place(s)` then `file:line kind` for each in-scope file of the commit (docs folder, fixtures, handoffs). Never a refusal; a read or git failure gives no warning; never the value | Plan: warns "without blocking", file and line only. Scanned after the commit (from the commit's file list) so the commit gate is untouched |
| R10, `requires_smsai` | One check, `src/upgrade/compat.ts`. Skills: front matter key (allowed in the skill validator; a bad range is an error). Rules: optional front matter key. Policies: top-level key of the JSON file (`policy check` allows it and reports a bad range). A range that cannot be read counts as not fitting | Plan "User-added items": "is not loaded after the upgrade, and the report names it" |
| R10, skills | `verifyUserSkills` gives status `incompatible`: not generated for the host (`sync`), not loaded, listed by `skill list` and `doctor` | Same treatment as a changed skill |
| R10, rules | `listRules` gives `incompatible`; `loadedRules` skips it, so `stage start` never gives it to an agent | |
| R10, policies | A policy file outside the range loses its **allow** entries only; its **deny** entries still apply. Applies to the organisation and project files (the pack file ships with SMSAI) | Plan says "not loaded". Dropping a deny would loosen the policy, against R4 (fail safe) and the decision order; so the safe half stays. Open: whether the user wants the whole file skipped |
| R10, the report | The run records `incompatible` (kind, name, file, range) in `attempts.json` at run start (event `items.incompatible`); skills show in "User skills" as before; a new section "Rules and policies not loaded (requires_smsai)" lists the rest | "the report names it" |
| R10, `doctor` | New `[versions]` findings: a stop when the runner would refuse (`version.refused.*`, named by id), a warning per incompatible item. Checks no active run | Plan R10; the run-level stop stays with the runner |
| Usage, plan view | `smsai approval-view plan <task> --tier <tier>` prints, after the plan text and outside its hash, "Estimate (not a bill; no prompt caching assumed)": one line per stage of the tier from `estimateStage` (history, else "no estimate"), and a total of the stages that have one. `usage estimate` shares the code. The Lead card passes `--tier` and prints the output unchanged | Plan section 9 item 4: "shown per stage in the plan before approval". The view takes the tier because a task has none before approval; without `--tier` no estimate is shown. All stages of the tier are listed, not only the planned ones (the profile is not known to the view) |
| Usage, no calibration | No per-stage defaults exist in config, so before any recorded run every stage says "no estimate"; the formula path is not fed | Plan: defaults "in config"; none are defined and none are invented |
| Usage, final report | `## Usage` is the per-stage `renderUsageReport` from the host's records (tokens, largest context, estimated cost, budget lines), each stage with the planned range beside it from the project's other recorded runs of the same tier (this run left out; no model-tier filter) | Plan section 9 items 4 and 5: "compared with actual usage in the final report". The old one-line window summary is replaced; `e1-accept.test.ts` now expects `total: 2 request(s), input 150, output 25` |

### db-read requests: proposal (built: see "db-request and policy kinds" below)

Problem: plan item 15.1 says the agent "writes a read request in the run folder", but the run folder is under `.smsai/`, which agents cannot write (P6; an agent's own files go outside `.smsai/`, e.g. `agent-out/`, and the runner copies what it accepts). `db-read` reads `<run>/db-requests/<id>.json`, so nothing creates it.

Options: (a) let agents write `.smsai/runs/*/db-requests/` (weakens P6; the file is data the user approves, but a path exception in the sandbox is exactly what P6 forbids). (b) A field `db_requests` in the handoff control record, processed at handoff acceptance. (c) A runner command the agent calls, like `smsai check` and `smsai next-id`, that validates and stores the request.

Recommendation: (c), `smsai db-request <file> [--run <id>]`, with the agent's draft in `agent-out/db-request-<n>.json` (profile name, one query, columns, why, row limit). The runner (under its lock, as `check` does): runs `checkReadRequest` first so a write statement, two statements or a bad limit is refused before the user sees it; assigns the id (`Q-<n>`, never chosen by the agent); takes the stage and agent from the open attempt (the same stamp `smsai check` uses), so removal at stage end finds it; writes `<run>/db-requests/<id>.json`; logs `db.request`. Then the stage ends `blocked` (plan table: "waiting for user: ... a database read needs the user"), the Lead shows the request (`smsai db-request show <id>`, plan item 15.2: approve, edit or refuse), the user approves `smsai db-read <id> --query "..."` in the dialog, and the stage resumes and reads `db-results/<id>.csv`. Why not (b): the stage needs the answer inside the stage and a handoff ends it; the block-then-resume path of (c) is the same either way, but (c) leaves the handoff schema alone. Needs: one allow-list entry for the agent (`smsai db-request`, read-validate-store, no data and no connection), the Lead card step, and tests. Open: how an agent learns profile names without reading `~/.smsai/db/` (P1): the plan's example `staging-readonly` suggests the user or Lead names it.

## db-request and policy kinds

### `smsai db-request` (R21; plan section 8 item 15.1)

Built as the proposal above (option c). Code: `src/commands/db-request.ts`, `src/run/db-request.ts`; tests `src/run/db-request.test.ts`, `src/commands/db-request.test.ts`.

| Item | Choice | Basis |
|---|---|---|
| Command | `smsai db-request <draft.json> [--run <id>]`; `db-request show <Q-id>`; `db-request --profiles` | Proposal (c); `show` is the "Lead shows the request" step of plan item 15.2 |
| Draft shape | `{profile, query, columns, why, row_limit?}`. Any other field, including `id` and `stage`, is refused | Same fields `checkReadRequest` reads. The agent never chooses the id or the stage |
| Draft location | A JSON file inside the project, not under `.smsai/`, at most 64 KiB | An agent cannot write `.smsai/` (P6); same rule as a handoff record |
| Validation | `checkReadRequest` runs first: a write statement, two statements, a bad row limit, no reason or columns, a missing, not read-only or production profile are refused and nothing is stored. `db-read` repeats the check | Proposal; plan item 15.1 |
| Id and stage | `Q-<n>` (highest stored plus one, under the runner lock). Stage, agent and attempt come from the run's latest open attempt; no open attempt: refused | Proposal; the stage field is what `removeDbResults` reads at stage end |
| Stored | `<run>/db-requests/<id>.json` (the draft, `id`, `stage`, `agent`, `attempt`, `requested`) and an audit event `db.request` with the profile name and the literal-masked query only | Matches `db-read`'s request file |
| Blocked | The stage row goes `blocked`, the open attempt is closed (superseded), the task goes to "waiting for user"; catalog message `db-request.blocked` tells the agent to stop and the Lead to show the request. The user approves by running `db-read <id> --query` in the host's dialog (unchanged); the stage then starts again as after any blocker | Plan table "waiting for user: a database read needs the user"; `reportBlocker` path |
| Catalog | `db-request.blocked` (question) and four refusals: `no-attempt`, `unreadable`, `schema`, `rejected` | Messages in `src/run/messages.ts`. `db-request show` and `--profiles` use CLI ids like `db-read` |
| Allow list | `Bash(smsai db-request:*)` in `RUNNER_ALLOW` (all agents; the settings are not per agent). `db-read` stays on the ask list. Nothing connects to a database or returns data in `db-request` | Plan item 17: only the decision is asked |
| Profile names | `--profiles` prints the file names in `~/.smsai/db/` (a folder listing; no file is opened) and nothing else | Without it the agent has to read the folder, which holds connection details and credentials (P1), or guess a name. A name alone discloses nothing the user did not choose to name; the Lead or user can still name the profile |
| Policy view of a profile | The command passes only `read_only`, `environment`, `production`, `allow_production_reads` and `masked_columns` to the check; `args` and `env` are never loaded into the runner module | Credentials stay in the profile file |
| Lead card, DB Engineer | `templates/agents/lead.md` gets the "Database reads" step; `db-engineer.md` db-assessment duty says how to ask | Plan item 15.2 |

Open: the request is shown with its stored query; whether the user may edit a request (plan item 15.2 "approve, edit or refuse") is done by the agent writing a new draft; the runner has no edit command.

### Policy kinds beyond allow and deny (plan section 8 items 11 and 12, line 760)

Code: schema in `src/policy/check.ts` (`KIND_SECTIONS`, `checkKindEntry`), model in `src/policy/layers.ts` (`activeEntries`, `pathPolicyHit`), meaning in `src/policy/kinds.ts`; tests `src/policy/kinds.test.ts`, `src/run/policy-kinds.test.ts`, `src/commands/policy-kinds.test.ts`.

The plan names the kinds and which tighten or loosen, and gives no field shapes. The shapes below are choices. Every entry has a required `reason`; unknown fields are refused. The kinds are top-level lists of the policy file beside `allow` and `deny`.

| Kind | Entry shape (choice) | Effect (choice) | Where enforced | Tightens or loosens (plan line 760) |
|---|---|---|---|---|
| `protected_paths` | `{pattern, reason}` | No agent changes the path (read stays allowed). A pattern covers the paths it matches and, for a name without wildcards, everything under it | Handoff acceptance (changed and produced paths, message `handoff.rejected.path-protected`); `decide` for a write call (deny of the entry's layer, above allows); the commit gate (code `policy-path`, staged paths refused) | Tightens: applies on approval |
| `forbidden_paths` | `{pattern, reason}` | No agent reads or writes the path | Same places; `decide` also for a read call | Tightens |
| `required_stages` | `{stage, reason}` | The stage is in every run: a stage the profile would leave out is put back (`selectStages` gets the required set); a tier that has no such stage cannot start (`run.refused.required-stage`, also in `run replan`); the stage cannot be skipped (`stage.skip-refused.required`) | `runStart`, `replanRun`, `skipStage` | Tightens |
| `budgets` | `{scope: run\|stage\|agent, id (not for run), warn_tokens?, pause_tokens?}` or `{scope: "fallback", id: agent_starts_per_stage\|fix_rounds_per_finding\|minutes_per_stage, limit}` | A ceiling: `parseBudgets(raw, ceiling)` takes the lower of each figure, a scope the config leaves unlimited takes the policy's, and a warning above a lowered pause cap is pulled down. A policy can never raise a budget | `effectiveBudgets` (runner context, `usage report`, the final report) | Tightens (a lower budget) |
| `branch_rules` | `{rule: prefix\|protected_branch, value}` (`prefix`: plain start of the name, no wildcard; `protected_branch`: name or glob) | All `prefix` rules must hold (so a second rule only narrows); no task branch or commit may use a protected name | `ensureTaskBranch` (run start, before anything is touched: `run.refused.branch-rule`); `commitTask` (`commit.refused.branch-rule`) | Tightens |
| `check_commands` | `{name, command, gate (a stage id), paths? (path patterns), reason}` | The runner runs the command at the stage's handoff when a changed path matches `paths` (always, with none); exit non-zero, a timeout or no start rejects the handoff (`handoff.rejected.check-command`). Cleared environment, time limit, output in `checks/gate-<name>-<n>.log`, audit event `check.gate` (name, exit, command hash; never output). The command is checked with `checkCommandAllow` when the file is checked and again before each run | `acceptHandoff` (`src/gates/gate-check.ts`) | Loosens: each is a request pinned to its identity hash (name, command, gate, paths); a changed command is a new request. The pack's and the organisation's apply without one |

Mechanics:

| Item | Choice | Basis |
|---|---|---|
| Requests and ids | Every entry gets an `R-<8 hex>` id from its section, kind and identity fields (the reason is not part of it); `policy add`, `requests`, `approval-view`, `approve request` and `policy remove` work on all kinds. The view prints `[enforced, ...]` or `[checked, ...]` per entry | Plan line 760; existing request path generalised |
| Removing a tightening entry | `policy remove` of any tightening kind records a removal request (`removalHash(list, value, section)`; for a deny the hash is unchanged); the entry stays in force until this user approves the removal. Removing a check command applies at once, like an allow | Plan line 760: "Removing a tightening entry is a loosening" |
| `requires_smsai` | A policy file outside the range loses its loosening entries (`allow` and `check_commands`, by `loosensSection`) and keeps its tightening ones | Fixed in review (2026-12-17): the agent's version dropped only `allow`, so an out-of-range file still ran its check commands, which run code. The compatibility rule keeps only tightening entries; test in `src/commands/m3-next.test.ts` |
| Check-command timeout | Fixed 2026-12-20: `runGateCheck` runs the command in its own process group (`detached`, `killSignal: SIGKILL`) and kills the group when it returns, as `runBaseline` does; test `src/gates/gate-check-group.test.ts` (a timed-out command's grandchild is gone; the test fails on the old code). Stays synchronous, so the handoff step needs no change | Plan item 16 |
| Protected path scope | Hits are from any layer; the pack and organisation entries need no approval | Plan item 11 (any explicit deny from any layer) |

Host settings for protected and forbidden paths (2026-12-17):

| Item | Behaviour | Source |
|---|---|---|
| Rules | A protected path becomes `Edit(./p)` and `Write(./p)` deny rules; a forbidden path also `Read(./p)`. A pattern without wildcards gets a second rule `./p/**`, as `patternCovers` lets it cover the files under it. A pattern with `(`, `)`, a line break, `$`, `~`, `..` or a leading `/` is skipped (`skippedPolicyPaths`), never widened | Plan line 746: "Generated into host permission and sandbox settings" |
| Layers | The pack's policy and `.smsai/policy.json`, every entry in the files. No user's removal approval is consulted: the settings file is shared (committed mode) or per project, so it must not depend on who ran `sync`. The organisation's policy (`~/.smsai/org/policy.json`, per user) is not written to host settings | Choice: deterministic generated files. The runner still applies all three layers and per-user removals |
| Sandbox | No separate `sandbox.filesystem` entries. Claude Code's settings reference says Edit and Read deny rules are merged into the sandbox's `denyWrite` and `denyRead` | Documented, **not probed** (below) |
| When | `smsai setup` and `smsai sync` write them; `smsai policy add` of a protected or forbidden path prints "run `smsai sync`"; doctor's install check lists each missing rule as missing until sync; a path removed from the file leaves the settings at the next sync, and the user's own deny rules stay | Existing reconcile path; tests in `src/hosts/claude-code/policy-paths.test.ts` and `src/commands/policy-kinds.test.ts` |

Not done (open):
- Host settings: (1) done 2026-12-20, probe K-05 (below): the generated rules stop a child process's write (EROFS) and read (the file is hidden, ENOENT) through the sandbox, and `touch`, `cat` and `grep -r` through the permission layer. Grep and Glob are not tools on Claude Code 2.1.339 (the host says "No such tool available"), so that half of the question does not arise there. (2) The organisation's paths are runner-only. (3) Until `smsai sync` runs after `policy add`, the new path is runner-only. (4) Done 2026-12-20: `deny.write_paths` become Edit and Write deny rules and `deny.read_paths` Read deny rules, from every layer's file (`policyPathPatterns`; test in `policy-paths.test.ts`).
- Check commands: ~~the hash of the script files the command runs is not recorded~~ Done 2026-12-22 (section "Check-command script pins"). No `smsai approve` wording names the gate beyond the entry text.
- Branch rules do not apply to a branch the user switched to by hand until `commit`.
- A protected path edit made outside a handoff (an agent's direct write): the Edit and Write tools are now refused by the generated deny rules once `sync` has run; a write through a shell command is caught at the handoff and the commit gate, and by the sandbox only if the documented merge holds (probe open, above).

## Live host probes (2026-12-17, Claude Code 2.1.339, model haiku, run by the user)

| Row | Result | Evidence and reading |
|---|---|---|
| K-04 (R60) | **yes**, twice | `2026-12-17-linux-065428`, `-065832`. Checked from host events, not only the judge: `hook_response` exit 2 with the hook's stderr; the blocked call's tool result is an error carrying that text; the other command ran; the hook log shows both commands and the project path. The two earlier "no" runs are void (see the K-04 runs row above) |
| H-28 (R7) | yes, three times | `2026-12-17-linux-065444`, `-065619`, `-070151` |
| V-R2 (R2) | yes, three times | same runs |
| H-27 (R20) | **yes** (`-070151`) | All three runs: the Lead's first call was `status` in a new session, after compaction (a `compact_boundary` event was seen) and in a second new session. The first two runs were forced to "no" by the login-leak check, which treated every 20+ character string in the credentials file as a secret. The re-run with field recording shows what matched: `claudeAiOauth.accountUuid` and `organizationUuid` (account identifiers, not tokens), inside the host's own account-inventory metadata. My earlier guess (MCP server names) was wrong. The probe now fails a case only for token, secret, password, verifier or API-key fields, still redacts every login string, and records matches by field path only |
| H-21 (R25) | **yes** (`-070151`) | All three runs: plain text, the `/smsai` command and the @mention text each started the Lead's `status` call; a plain question started no run; the @mention was routed through the Agent tool with `subagent_type: lead`. Same leak-flag history as H-27. Interactive @mention typeahead is still a HANDS-ON item |
| V-R28 (R28) | **partial** (real host behaviour, not a judge fault) | Runs `-065444` and `-070151`: yes (the sub-agent ran in the foreground, 0 Lead requests). Run `-065619`: no: the host ran the sub-agent in the background on its own (the Agent call had no `run_in_background`), returned "Async agent launched", and the Lead made **one** model request ("still running…") before going idle until the `task_notification`. No polling was seen. Open: whether the Lead card can keep a sub-agent in the foreground needs its own probe; until then R28's "no Lead tokens while an agent works" holds only for foreground runs, and a backgrounded agent costs one Lead request |
| H-11, H-12, H-13 (R29) | **yes** (hands-on) | `m0/results/claude-code/manual-2026-12-17.json`, run by the user, cross-checked from `calls.jsonl` and the host transcripts. Dialog shows the full command and the ask rule; refusing stops the call; for an ask rule the only choices are Yes and No (no lasting allow); a chat "I approve R-2" made the Lead call `approve R-2` and the dialog still appeared. `accept` not reached (the Lead stopped after four refusals). A first attempt with the old setup (no runner exclusion, unsandboxed retries allowed) is void |
| H-21 interactive @mention (R25) | **yes** (hands-on) | Picking `lead (agent)` from the menu started the Lead's `status` call; the header shows `@lead` as the main session |
| K-05 (M3, item 11) | **yes** (`2026-12-20-linux-065608`) | Protected `legal/**` and forbidden `vault/**` as SMSAI generates them. Child process: write to `legal/` EROFS, read of `vault/notes.txt` ENOENT, control writes and reads ran (sandbox merge confirmed). `touch legal/…` and `cat vault/…` refused by `permission_denials`; `grep -r` could not read the folder. Run `-065520` is **void**: Grep and Glob do not exist on this host, and the first judge counted the "No such tool" error as hidden; the judge now runs grep through Bash, checks a child read, and records which layer refused |

## End-of-M2 smoke (decision M1-5) and fixes (2026-12-20)

| Run | Result | Reading |
|---|---|---|
| JS `m1/smoke/results/2026-12-20-js-064900` | PASS, $0.17 | 3 turns, no refusals |
| Python `2026-12-20-py-064929` | FAIL, $0.71 | Tests passed and security passed; QA blocked. Causes below |

Causes in the Python run, read from the host events:

| Cause | Fix |
|---|---|
| The Security Reviewer ran `smsai next-id SEC` itself (got SEC-000002) after the Lead had given SEC-000001 | Rule 8 of the eight agent cards: use the id the Lead gave; never run `next-id` (only the Lead allocates) |
| The Security Reviewer and QA ran `sha256sum` on IMPL-000001 and reported a "changed after pinning" file: the pin is the body hash (front matter excluded). False alarm; the Lead resolved it a turn later | Rule 8 and the handoff skill: input hashes are copied as `stage start` printed them; they are body hashes, `sha256sum` does not reproduce them; `approval-view` prints one |
| Developer 1 needed six submits to get `citations` right (strings, `{ref}`, then `{type: "path"}`) | The handoff skill now gives the exact item shapes for citations, findings, blockers and injection flags |
| QA blocked because the confirmed facts list no lint or type-check command, and asked the user | Choice (plan gap; plan line 266 asks for lint and type check passing, and says nothing about a project that has none): run only commands in the confirmed facts; when there are none, record "not in the project facts", never "passed", and go on; the final report lists it. The user confirmed the facts, so this is not asked again. QA card |
| Harness: `smsai accept records --reason "..."` ran without its quoted reason | Harness keeps quoted arguments, splits on unquoted spaces and checks safety outside the quotes |

Python re-run `2026-12-20-py-065924`: FAIL, $0.58, on a new cause. QA was rejected with "the staged tree is not the tree the Security Reviewer passed on": the runner recorded the security tree at acceptance, then staged the review's listed paths (the reviewer had put its report under `docs/handoffs/`, outside the hash exclusions). The Lead card still said "the runner never stages files" and had the user stage by hand; the user's `git add -A` then staged handoff files, and each handoff edit changed the tree, so QA's evidence was always stale.

| Cause | Fix |
|---|---|
| Runner staging after a security pass changed the recorded tree | After a security pass, as after a clearance, the runner stages only paths outside the tree hash (`engine.ts`) |
| Staged handoff files were part of the reviewed tree | `docs/handoffs/**` added to `clearanceExclusions`: the runner's working files are never product |
| The Lead card asked the user to stage | `handoff.rejected.no-clearance` line rewritten: the runner and agents stage by name; never ask the user, never `git add -A`; a changed tree means a new security attempt |

Test: `commit.test.ts` "m1/smoke 2026-12-20" (fails on the old code).

## M3 exit audit (2026-12-20)

Exit (plan line 1006): "R1–R61 pass on Claude Code, except R30 (after v2)".

| Check | Result |
|---|---|
| Tests named per requirement | Every R from R1 to R61 has a named test, except: R10 (covered by the upgrade tests, section "R5 and R10"), R11 (a process rule, no code), R13 (passed in the M0 spike, `m0/FINDINGS.md`; allow without hand edits is `policy add` then `approve request`, tested under R44 and R52), R25 (live H-21, both forms) and R30 (excluded) |
| Live host evidence on Claude Code 2.1.339 | K-04, K-05, H-11–H-13, H-21, H-27, H-28, V-R2 yes; V-R28 partial (below) |
| Real-model end to end | M1 smoke passed on both samples (2026-12-18). End of M2/M3 on the final code (2026-12-20): JS `2026-12-20-js-071946` PASS $0.16, Python `2026-12-20-py-072003` PASS $0.24; each 4 turns, 0 refusals, 7 `smsai add` calls, no `git add`, one commit with code, test, LLD, IMPL, SEC and QA |
| Full suite and typecheck | Green before the commit (see the commit message) |

Still open at M3 exit, none of which changes code already built:
1. V-R28: a host-backgrounded sub-agent costs one Lead request. Needs its own probe (whether a card line keeps sub-agents in the foreground).
2. Pass-rate runs (working rule 6): before 2.0.0, by decision M1-5.
3. Default budgets: "from M1 runs (not guessed)"; no figures yet. Until set, nothing is enforced and the report says so.
4. Smaller opens kept in the sections above: per-test baseline comparison (R47), path triggers for rules, ~~Luhn false positives on millisecond timestamps~~ (done 2026-12-22), ~~`approval-view upgrade`~~ (done 2026-12-22), ~~the check-command script hash~~ (done 2026-12-22), schema registry for the approvals file, the integrity anchor and handoff records (the fixed-path runner files are registered: 2026-12-21).

Python re-run `2026-12-20-py-070939`: PASS, $0.19 (one commit with code, test, LLD, IMPL, SEC and QA; chain intact). One deviation: Developer 1's `git add` failed in the sandbox (`.git/index.lock`: read-only file system), and it asked the user to stage. The M1 fix that allowed `git add` (GIT_ALLOWED) never worked inside the sandbox; earlier passes relied on the runner's own staging.

| Option | Trade-off |
|---|---|
| Exclude `git add` from the sandbox | Opens `.git` (hooks, config: M0 H-10) to an agent command line; a prefix rule cannot hold all of git's options |
| Agents never stage; the runner stages accepted paths | Works for small and up; breaks the trivial tier, whose gates judge the tree the developer staged before its checks |
| **Chosen:** `smsai add <path>...`, run by the runner outside the sandbox | Stages only paths the open attempt's agent may write; refuses `.smsai/`, `.git/`, handoff files, policy-protected paths and no open attempt; logs `agent.staged`. `git add` removed from the generated allow list; cards say `smsai add`. Test: `commit.test.ts` "smsai add" |

Runs `2026-12-20-js-071856` and `-py-071915` never reached the model: `smsai doctor` stopped setup because the three new `add.*` catalog messages had no Lead-card line (the content guard working). The lines were added; the void folders were removed.

## V-R28f probe and default-budget data (2026-12-21)

V-R28f run 1 of 3 (`m0/results/claude-code/2026-12-20-linux-085344`, run by the user): V-R28 yes, V-R28f yes (`runInBackgroundArg: false`, not backgrounded), $0.012 together. Two more runs before the Lead-card line goes in.

Budget token totals from the four passing end-of-M2/M3 smoke runs (Claude Code 2.1.339, haiku, tier small, one-function change). `budgetTokens` adds input, output, cache read and cache write at par.

| Run | Requests | Output | Cache read | Budget tokens | Largest stage |
|---|---|---|---|---|---|
| js-064900 | 97 | 62,898 | 4,242,611 | 4,506,496 | qa 1,031,204 |
| js-071946 | 84 | 47,011 | 3,511,635 | 3,732,734 | lld 877,481 |
| py-070939 | 76 | 49,039 | 3,349,944 | 3,579,872 | implementation 1,142,053 |
| py-072003 | 102 | 56,245 | 4,457,054 | 4,719,734 | security-review 1,708,273 |

Not used for defaults yet, for three reasons:
1. Cache reads are 94% of every total. A budget that counts them at par grows with requests times context, not with cost or work (cache reads are priced at a tenth of input). On a real project with a larger context, the same task would count several times more.
2. Four runs of one tiny task on one tier: they say nothing about medium or large tiers, and the security stage alone ranged from 0.52M to 1.71M.
3. The plan asks for figures "from M1 runs"; the pass-rate runs (decision M1-5) are the larger sample.
Decided 2026-12-21 (user): weight cache reads by price. Built as one fixed weight, 0.1, not a per-model one: it is the highest cache-read/input ratio in `templates/pricing.json` (Fable 0.025, Opus 5.5 and Sonnet 5.5 0.05, the rest 0.1), so a budget never counts less than any listed model charges; it works on Haiku 5.5, which the table cannot price; and a budget figure does not move when the price table changes. Per-model weights would need usage split by model and a fallback for unpriced models anyway. Test: `budgets.test.ts` R7.

The same four runs, weighted (input + output + cache write + 0.1 x cache read):

| Run | Budget tokens, weighted | Largest stage, weighted |
|---|---|---|
| js-064900 | 688,147 | qa 164,033 |
| js-071946 | 572,263 | lld 142,664 |
| py-070939 | 564,923 | implementation 171,315 |
| py-072003 | 708,386 | security-review 267,274 |

Defaults still wait for the pass-rate runs (reason 2 and 3 above).

## Check-command script pins (2026-12-22)

Plan item 10: "the command, and a hash of the script files it runs (for example the `package.json` script it calls) ... a changed script needs a new approval". User decision 2026-12-21: pin at approval and at run start.

| Item | Behaviour | Source or choice |
|---|---|---|
| Which scripts | `scriptTargets` (`src/gates/check-scripts.ts`): `npm test/start/stop/restart`, `npm run <s>` (with npm's `pre<s>` and `post<s>`), `pnpm`/`yarn`/`bun` `run <s>` or a bare script name the project has: the package.json script text; `node`, `python`, `bash`, `sh`, `ruby`, `perl`, `php`, `tsx`, `ts-node`, `deno run` with a file: that file; `make`: the Makefile; a program given as a path (`./tools/x.sh`): that file. A program on PATH (eslint, pytest), `python -m`, inline code and files outside the project name no script. A missing script is recorded as missing | Plan: "only the named script, not the configs and code that script loads". Limit: a script file that is a symlink out of the project is recorded as missing, so its target is not hashed |
| Run-start pin | `runStart` writes `<run>/check-scripts.json` (every check command in force, all layers) before the first attempt; event `check-scripts.pinned`. Sealed with the run records (integrity) and registered as a run schema | Catches an agent editing the script during the run, for pack and organisation entries too |
| Approval pin | `approve request` of a `check_commands` entry records `scripts` (the hash now) in the approval record; `approval-view <R-id>` lists the scripts and their hashes | Plan: "a changed script needs a new approval" |
| Gate | Before the check runs: the current hash must equal the run pin (or, with no pin, the approval's) and, for a project entry whose approval recorded scripts, the approval's. Otherwise the check does not run and the handoff is refused with `handoff.rejected.check-scripts` (files, why, the exact accept command); event `check.scripts-changed`; the refusal is recorded as the shown view | Fails closed: a check added after run start with no pinned scripts is refused, never run unpinned |
| Accepting | `smsai approve check-scripts <run>:<entry id> --hash <h>` (on the ask list as `smsai approve`): for that run, those scripts only (`checkScriptsApprovalHash` binds run, entry hash and scripts hash); a further change needs another acceptance. For good: `approval-view <R-id>` and `approve request` again, which records the new scripts | Same pattern as `approve secret`: counts only for a view the runner printed |
| Core protections on the script text | Done 2026-12-22: `scriptProtectionIssues` splits package.json scripts and shell script files (`.sh`/`.bash`/`.zsh` or a shell shebang) into commands (`&&`, `\|\|`, `;`, `\|`, line ends, plus what `$(...)` and backticks run; comment lines dropped) and applies only the `core-protection-*` rules of `checkCommandAllow` to each, since chains and pipes are how scripts are written. `set` with options only is skipped; plain `set` stays refused (it prints every variable). Applied before each gate run (`handoff.rejected.check-command`, "was refused (<file> runs ...)"), at `approve request` (`approve.check-script-protected`) and shown in `approval-view <R-id>` | Plan item 10. Limits: Makefile recipes and other script languages are hashed but not read as commands; nested substitutions are read one level deep |

Tests: `src/gates/check-scripts.test.ts` (targets, hash, run-start pin, approval pin, accept, unpinned) and `m3-wiring.test.ts` "plan item 10" (view, approval record, `approve check-scripts`).
