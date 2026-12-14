# M1 — Core on Claude Code: work breakdown

Source: `plan.md` section 11 (M1 row), sections 2, 3, 6, 7, 8, 9 and 10. M1 extends the runner parts built in M0
(`src/core`, `src/policy`, `src/hosts/claude-code/settings-check.ts`) and does not rebuild them (decision M0-1).
Started 2026-12-15 before M0's hands-on checks (decision M1-0 in `plan.md`): the approval flow (R29, R45) is built
last, so a hands-on result that changes it costs the least.

## Rules for every work package

- TypeScript under `src/<area>/`, tests beside the code with `node:test`, no runtime dependencies (decisions L1, L2).
- Each package owns its folders only. `src/cli.ts`, `package.json` and `tsconfig*.json` are changed only by the
  integrator (one writer), who wires each package's exported functions into commands.
- Reuse `src/core/json-file.ts` (safe writes, errors with line and column), `src/core/lock.ts`,
  `src/core/audit-log.ts`, `src/core/glob.ts` and `src/policy/core-protections.ts`; never copy them.
- Done means: `npm test` and `npm run typecheck` pass, every requirement the package claims has a test named after it.

## Waves

| Wave | Package | Owns | Requirements |
|---|---|---|---|
| A | A1 Config and schemas: `.smsai/` layout, `smsai.json`, agent, stage-contract and tier files, a small schema validator with field paths, `---json` front matter (read, write, body hash), stage-graph check per tier, default stage and tier definitions | `src/config/`, `src/docs/frontmatter.ts`, `templates/config/` | R4, R49, R50 |
| A | A2 Init scan: read-only TOML reader, manifest scan for JS/TS and Python (others detected, "no stack skill"), draft `facts.json` with sources, code map for JS/TS and Python imports, P1 paths never read | `src/toml/`, `src/init/` | R24 (scan), R27 (map), R42 |
| A | A3 Gates: `smsai check` (confirmed command, cleared environment, bounded output to the run folder, check-run ids as observed evidence), secret scan, debug-code scan on added lines, tree hash, commit with hooks off, commit-path refusals, PR description | `src/gates/`, `src/git/` | R1, R22, R35, R41, R47, R53 (gate), R55 |
| A | A4 Usage: read Claude Code's session records read-only, tokens per session and sub-agent, pricing table and estimates, "not available" when absent | `src/usage/` | R7, R28 (tokens) |
| B | B1 Run engine: tasks (`tasks.json`), `run start`, `stage start` (attempt ids, inputs pinned by hash), handoff control records, verdicts, blockers, skips, `status`, message catalog | `src/run/` | R2, R8, R20, R26, R28, R31, R43, R46, R49 (runtime), R59 |
| B | B2 Documents and approvals: id allocation, indexes, approval view, one-time approval requests with hashes, frozen documents, open questions, traceability gate | `src/documents/`, `src/approvals/` | R32, R33, R39, R45, R58 |
| B | B3 Claude Code adapter: `setup`, `sync`, `uninstall`, committed and local-only modes, `generated.lock`, settings entries, marked import block | `src/hosts/claude-code/` (beside the M0 settings check), `src/setup/` | R9, R23, R53, R54 |
| B | B4 Content: agent cards, Lead instructions for every catalog message, stage contracts | `templates/agents/`, `templates/stages/` | R2, R25 |
| C | C1 CLI wiring and end-to-end: sample Python and JS/TS projects, the scripted end-to-end test on Claude Code | `src/cli.ts`, `e2e/` | M1 exit |

Wave B starts when A1's config types are merged; B packages depend on A1 only. Wave C runs on the merged result.

## Implementation choices not stated in `plan.md`

Each is labelled with its basis. "Choice" means the plan is silent and the package picked something reversible;
anything that changes behaviour the user sees goes to `plan.md` section 13 as a decision instead.

| Package | Choice | Basis |
|---|---|---|
| A1 | Stage, tier and agent definitions live in `.smsai/stages.json`, `.smsai/tiers.json`, `.smsai/agents.json` (one `CONFIG_PATHS` constant); agent cards stay in `.smsai/agents/` | Choice: the plan's layout names `agents/` for cards but no file for stage contracts or tiers |
| A1 | A stage input may list alternatives (`lld|request`); user sources are `request`, `bug-report`, `plan`, `project-facts` | Choice, needed because lld has no TDD in the small and bug tiers and test-spec precedes lld in the bug tier (plan section 3, stage order per tier). Limit: an alternative that is a user source is always satisfied, so the static check cannot catch a custom tier that drops lld; B1 must refuse a stage whose pinned inputs are missing at run time, as section 3 (stage contract) requires |
| A1 | The bug tier's order lists both infrastructure and db-review | From the plan: "db-review or infrastructure if needed", and optional stages "run where the table above says" (its *runs when* column). B1 must include a listed optional stage only when its condition holds, never require the user to skip it |
| A1 | `smsai.json` has free-form `skills` and `budgets` objects for now | Placeholder: their schemas come with skills (M2) and budgets (M3) |
| A1 | The Lead's stages are `["*"]` | From the plan's team table: "All (coordinates)" |
| A1 | Default agent tools are host-neutral names (read, search, edit, write, shell); developers' writable paths are `**` under the policy's denies | Choice; the adapter maps them to each host's tools (B3) |
| A3 | The commit keeps the user's own signing setting (`--no-gpg-sign` removed in review) | Respect the user's git configuration; test repositories turn signing off for themselves only |
| A3 | `trialMerge` tries `git merge-tree --write-tree` (git 2.38+) and falls back to the classic form | Only the fallback is tested here (git 2.34.1); the newer path is untested |
| A3 | The secret scan is heuristic: placeholder words (`example`, `your-`, `xxxx`) are not findings; a multi-line key is caught at its BEGIN line | Known limits, to be measured against a seeded set before 2.0.0 |
| A4 | The pricing table holds no prices (`null`, `verified: false`) | No price is entered without a source; real prices are filled in from the provider's published list in M3 |

| A2 | The scan never enters `node_modules`, `.git`, `dist`, `build`, `out`, `target`, `vendor`, `generated`, `__generated__` | Choice (plan: "skips vendored, generated, cache and P1 paths"); a real source folder with one of these names is missed. To be confirmed at `init --confirm` |
| A2 | Default limits: 20,000 files, depth 10, 1 MiB per file, 16 MiB read in total, 5,000 mapped source files | Choice (the plan asks for limits, not values); every limit hit is recorded in the facts |
| A2 | The base branch is "unknown" when `origin/HEAD` is missing and no local main, master, develop or trunk exists | The user confirms the base branch at `init --confirm` (plan section 7); nothing is guessed |
| A2 | The TOML reader passes the official toml-test suite, TOML 1.0.0 files: 717 of 717 (`src/toml/toml-test/`, upstream commit in `SOURCE.md`). Fixed to get there: time offsets over 23:59, strict UTF-8 (a file that is not valid UTF-8 is "present, not read"), a second byte-order mark | Plan section 6 requirement, met 2026-12-15 |
| A2 | Not built yet: `init --refresh` / `--rebuild` (facts carry source hashes for it); workspace-package and path-alias imports are listed as unresolved | Later in M1 or M2 |
| B2 | Document numbers come from `.smsai/doc-counters.json` and the files on disk (highest + 1), so a deleted number is never reused; on a clash with the base branch the local, unapproved document is renumbered | Plan section 3 (ids; "the newer document is renumbered") |
| B2 | Open questions are kept as JSON front matter of `docs/open-questions.md` with a generated table as body; only an open *blocker* question blocks | Plan section 6 (front matter is JSON) and section 3 (open questions) |
| B2 | The approval view finds scope, decisions, risks and open questions under headings with those names | Choice: B4's document templates must use these headings |
| B2 | At the end of lld, a "planned test" is a criterion cited in an LLD section whose heading names tests, or in a test spec | From the plan's order (section 3): at the end of lld only the LLD exists in most tiers; B4's LLD template must carry a tests section |
| B2 | Traceability phases are not cumulative beyond the unknown-id check (lld, test-spec and qa each check their own part) | The bug tier runs test-spec before lld (section 3), so a cumulative check would fail there |
| B2 | Not built yet: marking downstream documents for re-approval when an approved one is superseded | Needs the run state and the approvals package (built last, decision M1-0) |
| B3 | Generated settings use `defaultMode: "dontAsk"` with allow rules for runner commands and agent write paths | Plan section 8 item 9 (deny by default); M0 H-01 showed `dontAsk` refuses unlisted writes |
| B3 | Writable-path allow rules are the union over agents and only those that pass `riskOf`; `**` (developers), `.smsai/runs/**` and `.github/workflows/**` are skipped and reported | Claude Code settings are per session, not per agent. Open: decision M1-3 (developer writes) |
| B3 | The Lead in committed mode is a marked CLAUDE.md block importing `@.smsai/agents/lead.md`, written only with the user's consent | Plan section 7 ("default agent or main instructions"); M0 H-22 verified the `@` import. Local mode has no Lead wiring yet: decision M1-2 |
| B3 | Model ids come from `.smsai/models.json` (`{"claude-code": {"strong","standard","light"}}`); with no file the `model:` line is left out and the host default applies | Choice: the plan has tiers but no model-id location, and ids are not hard-coded. To confirm with M3 |
| B3 | Secret denies are the M0 spike's exact names at the project root; nested `.env` files are not denied | Verified form only (M0 H-04); a `**` form is unverified. Limit, to probe before 2.0.0 |
| B3 | `denyWrite` is `./.smsai`, plus the absolute path in local mode only | M0 X5 tested both forms together; an absolute path must not be committed |
| B3 | A shared JSON file is rewritten with its detected indent, key order and final newline; a file not in `JSON.stringify` layout is normalised, so uninstall is not byte-identical for it | Known limit (untested). Storing the original text could copy secrets into the lock |
| B3 | `settings.local.json` is not added to the exclude block | M0 H-26 saw git status stay clean; that Claude Code ignores it itself is not verified |
| B3 | The core modules `json-merge`, `blocks` and `lock` have unit tests (`src/setup/core.test.ts`, added in review) | Closes the gap the B3 report named |
Packaging: `templates/` ships in the npm package (`package.json` `files`, done), so the default config and the
pricing table resolve once installed.
