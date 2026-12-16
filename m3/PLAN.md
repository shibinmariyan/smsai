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
| Open | CLI, host lists and runner hooks not wired yet; `BUG.md` template lacks `suggested_owner`, `filed_by`, `security`; no deny for agent `git merge`, `rebase` or `pull`; `detectCollisions` and `renumberDocument` have no caller | Next wave |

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
| Open | Not wired yet (policy check, run start, commit gate, `approve secret`, installs); no advisory (vulnerability) source, since the plan names none; composer and gem have no lookup | Next wave |
