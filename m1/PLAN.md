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
| B1 | One run per task, id `run-<task id>`; the attempt ledger is `attempts.json` (`ledger.json` is kept for the changed-files ledger, plan section 9 item 7) | Choice: the plan is silent on run ids; one run per task makes a cut-off start recoverable |
| B1 | Optional stages map the prose *runs when* to the task profile: onboarding if facts are stale, db-assessment if a database exists and the data area is touched, db-design on schema changes, db-alignment with db-design, infrastructure if that area is touched, db-review with db-design or schema changes | Choice (the column is prose). No default tier lists onboarding, so stale facts add nothing yet |
| B1 | Documents the user approves before later stages: brd, tdd, lld, test-spec, db-design, checked at their current file hash | Plan section 3, tier table approvals column |
| B1 | A handoff names the documents it made in a `produced` field; each must be a kind the stage produces, exist and be among the changed paths | Choice: the plan lists no such field |
| B1 | On the bug tier, `bug-report` falls back to the request text when no BUG document is linked | Choice; open question: where an unlinked bug report lives |
| B1 | A handoff is also rejected when a pinned input changed on disk since the attempt started | The detective side of pinning inputs by hash (plan section 3, stage contract) |
| B1 | A pass cites only passing check runs; QA and security review must cite at least one (changed in review: B1 first required one for every review stage, but plan section 8 item 20 lets database reviews rest on citations) | Plan section 8 item 20. Not enforced yet: that the runs are the reviewer's own and that a security pass includes a secret scan, because check records carry no attempt id or kind (R61 gap) |
| B1 | A failed verdict names owners; each owner's stage and the reviews after it are reopened. The three-round limit counts failed verdicts per finding id | Plan section 3 (findings); finding ids must stay stable across rounds |
| B1 | Injection flags block acceptance until the user has seen them (approval subject `flags`, by hash) | Plan section 8 item 19 |
| B1 | The detective check keeps a hash per run record and the log head outside the project; a call killed mid-way is forgiven once if the log still matches | Plan section 8 item 6 |
| B1 | Not built: one tracker row per implementation task after lld (needs LLD parsing); the R49 runtime stop on changed files outgrowing the tier; gating on open assumptions and blocker questions; what "initialised" means beyond `facts.json` existing | Remaining M1 work |
| B4 | Cards use `---json` front matter (`id`, `card_version`), with the shared rules first for prompt caching; the Lead's card carries rules 4 and 6 to 11 only | Plan sections 3 and 4. The plan does not say which rules bind the Lead; rules 1, 3, 5 and 12 contradict its duties |
| B4 | The approved templates are BRD, TDD, LLD and TS, with Scope, Decisions, Risks and Open questions headings; the LLD has a Planned tests section; IMPL, QA, SEC and BUG are per-round logs without them | Plan section 3; B2's approval view and trace gate are run on the templates by `src/content/` |
| B4 | No ADR, project-facts or run-notes template | The plan names ADRs and the facts file but gives no format or id type |
| B4 | The Lead card has one entry per runner message id (65), checked against the catalog by `src/content/`. Entries the plan does not settle, to confirm in the end-to-end runs: `runner.busy` retries once; an unknown tier or bad profile is re-proposed to the user; rejected handoffs go back to their author; `integrity.resealed` is only reported (who reseals, and how, is open); `run.resume.all-done` leads to the final report and acceptance | From the catalog's `when` and text and plan sections 2, 3 and 8 |
| Review | Write paths in `templates/config/agents.json` now follow plan section 4: architect adds `docs/architecture/**`; db-engineer is `docs/database/**` only (no migrations); security is `docs/security/SEC-*.md` and bug files | Plan section 4 *May change* lines. Open: the Architect may change "the project facts file", but it lives in `.smsai/`, which agents cannot write (P6) |
| C1 | `smsai check` runs only a command that is exactly one of the confirmed `facts.json` commands once facts are confirmed | Plan section 8 item 10 (confirmed commands are the allowlist) |
| C1 | `init --confirm --hash <sha>` must name the current `facts.json` hash and writes `.smsai/facts-confirmed.json`; "initialised" means that confirmation matches the facts | Plan section 7 (the user confirms the facts); answers B1's open question |
| C1 | Plan and flags approvals live in `~/.smsai/approvals/<project>.json` (`SMSAI_HOME` moves it); an approval is refused unless that exact hash was shown first | Plan section 8 item 11; R45 (one-time approvals tied to what was shown) |
| C1 | `run start --plan <file>` takes the plan as a file whose sha256 is the plan hash; `--profile` is inline JSON | Choice: the plan names no plan file format |
| C1 | `setup --consent-instructions` opts in to the CLAUDE.md block | Plan section 7 ("after the user says yes"); setup is non-interactive |
| C1 | A cited id is known when it appears in a document id or body, or in the questions register | Choice, so the citation check (R59) has something to resolve against |
| C1 | Not built: the commit command and `cleared` event, `task --pr`, `init --refresh/--rebuild`, `approve R-n --grant`, `upgrade`, `skill`, `rule`, `policy add/remove`, editing facts between scan and confirm | Remaining M1 work, or M2 and M3 |
| Review | The policy check judges a wildcard file name by the names it is aimed at: `Dockerfile*`, `docker-compose*.yml` and `SEC-*.md` pass; `.env*`, `credentials*`, `id_rsa*`, `*.pem` are still refused | Found wiring the CLI: those agent paths were refused for odd overlaps (`Dockerfile.pem`) that a broader `dir/**` rule, which passes, also covers |
| Review | `run resume`, `stage block` and `status` with flags are on the runner allow list; `smsai abort` is on the ask list | `abort` ends the user's task, so it is the user's call (plan section 8 item 17) |
| Review | `generated.lock` records the user's own allow rules found when setup first writes the settings file; doctor warns on those and stops on rules hand-added later | Plan section 8 item 17 ("the user's own harmless allow rules from before the run only produce a warning"); C1 found doctor stopping on them |
| Review | Local mode wires the Lead with the same marked import block in `CLAUDE.local.md`, listed in the local exclude block; both modes need `--consent-instructions` | Decision M1-2, M0 L-01 |
| D1 | When a security-review pass is accepted the runner records the staged tree hash itself; a QA pass is accepted only if something is staged, no tracked file has unstaged edits, and the hash equals the security-review hash. Otherwise it is rejected with `handoff.rejected.no-clearance` and the attempt stays open | Plan section 3 (QA clearance, "What is cleared"); R1. Rejecting rather than accepting without a clearance avoids a run that cannot reach commit |
| D1 | The runner never stages: the user or Lead runs `git add` before the reviews | Choice: the plan hashes "the staged tree" but names no stager |
| D1 | The tree hash excludes `<docs>*/index.md`, every `<docs>security/SEC-*.md` and every `<docs>qa/QA-*.md` | Plan section 3 "What is cleared". Gap: approval records in front matter are not excluded, so approving a document after clearance voids it |
| D1 | `smsai commit` is runner-owned (on the runner allow list, added in review), not a P6 decision: it commits only a cleared tree after the commit gate. Hooks point at an empty folder with `--no-verify`; a changed tree voids the clearance and reopens security-review and qa; an existing commit of the cleared tree is recovered, not redone | Plan section 8 items 3 and 19, R55; P6 does not list commit |
| D1 | Debug code on added lines refuses the commit | Plan section 8 item 3 lists it as a pre-commit gate (section 7 calls it a check) |
| D1 | Commit message: the title, then `Task:`, `Run:` and `Cleared tree:` lines. `docs/PR_DESCRIPTION.md` comes from a local trial merge against `--base` or the confirmed base branch; "Tested locally" stays unticked | Choice: the plan gives no message format |
| D1 | Not built: branch creation per task (`createBranch` exists, nothing calls it; commit does not refuse on the base branch); the trivial tier's "runner gates passed" clearance; bug status "fixed (commit)"; accept removing the run folder and writing the final report | Remaining M1 work |
| D2 | `init --scan` proposes source folders: a top-level folder holding JS/TS/Python source becomes `<folder>/**`, split around migrations, infrastructure, CI, host and protected folders; root source files get no rule (a `rootSource` fact says so) | Decision M1-3; plan section 6 (the code map covers JS/TS and Python only, so other stacks are listed by hand) |
| D2 | Developer Edit/Write rules are the confirmed folders plus `<docs>/impl/**`, only while `facts-confirmed.json` names the current `facts.json` bytes; `init --confirm` refuses a folder that fails the policy check; `**` never becomes a rule | Decision M1-3; "confirm what was shown" |
| D2 | `init --confirm` does not run `sync`: it says to, and doctor stops until it is done | Choice (review): confirming facts never rewrites host files unseen; host files change only through setup and sync |
| D2 | Changing the source folders after confirmation means confirming again | Choice (review): any edit to `facts.json` changes its hash, so no write access widens unseen |
| D2 | Open limit: Claude Code permissions are per session, not per agent, so every agent holds the union of write rules (developers can write `tests/**`; QA and infra can write the source folders) | M0 B3 finding; needs the per-agent runtime check (R49), not settings |
| E2 | `init --refresh` keeps a fact's bytes while its source file has the recorded hash (or still exists, for facts without a hash), so an unchanged project keeps its confirmation; a changed manifest refreshes that package and its npm dependents; a root manifest, lockfile or workspace file refreshes everything. Refresh never writes `facts-confirmed.json`: it says when re-confirmation is needed | Plan section 6 (refresh by hash); "confirm what was shown" |
| E2 | `init --rebuild` reparses the map, replaces `facts.json` from a fresh scan and prints what it discards; the parse cache is `.smsai/map/parse-cache.json` | Plan section 6 (rebuild fully; `.smsai/map/` is git-ignored) |
| E2 | `git.branchPattern` is a `{task}`/`{slug}` template, reported only when at least 2 branches and two thirds of candidates match; otherwise null. `branchSamples` is replaced only when the base branch or the pattern changes, so new task branches do not void confirmation | Plan section 6 ("the branch naming pattern (from existing branches)"); no pattern is invented |
| E2 | Open: dependents are followed for npm packages only; the model-analysis step (section 6 step 3) does not exist yet, so refresh is a deterministic rescan; bare `init --scan` still overwrites `facts.json`, dropping hand edits such as added source folders | Remaining work |
Packaging: `templates/` ships in the npm package (`package.json` `files`, done), so the default config and the
pricing table resolve once installed.
