# M3 — Usage report, budgets, estimates, pricing: choices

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
| Open | Wiring (CLI, `approve request`, approval view, ask list, run-start policy hash and rule loading); policy schema has only the allow and deny lists (protected paths, required stages, budgets, branch rules have no shape in the plan); multi-layer `policy check`; secret-scan user rules; dependency check | Remaining M3 work |

## Not done in this slice

- The runner calling `checkBudgets` after each step and pausing (needs `src/run/**`).
- Putting estimates in the work plan (the Lead's plan view) and the comparison in the final report.
- Budget entries in the policy schema with a required `reason`, and "lowered budget" policy layers (plan section 8 item on policies).
- Other hosts' usage records (Codex and the rest).
