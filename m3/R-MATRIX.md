# R1–R61 coverage matrix (2026-12-16)

Produced by a read-only lower-tier agent from plan.md, test files and probe results. Tests were read, not run. This is a gap list to drive work, not verification.

# R-matrix: plan.md R1..R61 vs tests and host probes

Source of requirements: `/var/www/html/personal/agentic_developments/principle_ai_engineer/smsai-v2/plan.md` lines 913-973 (one row per R).
Test evidence: `src/**/*.test.ts` (grep for R-tags, then read names and assertions). Tests were read, not executed.
Probe evidence: `m0/results/**/summary.json`, `m0/spike/` offline run (`m0/results/spike/2026-12-14-offline/summary.json`), `m0/FINDINGS.md`.
Probe-plan mapping (`m0/probe-plan.md` section 4) only links R9, R13, R14, R18, R19, R26, R29 to probe rows. No other R is mapped to H-rows.

Status key: tested = a named test asserts the behaviour; probe = host-probe evidence only; partial = tests or probes cover part; none = no evidence found.

| R | requirement (short) | status | evidence (file:line or probe id) | gap |
|---|---|---|---|---|
| R1 | A change after QA or security review voids the verdict; commit refused until review reruns | tested | src/commands/commit.test.ts:162, :178; src/gates/gates.test.ts:169 | none |
| R2 | Every runner message has a Lead instruction; Lead reports it correctly | partial | src/run/messages.test.ts:11, :24; src/content/content.test.ts:59 | catalog and content checks only; no live check that the Lead reports each message |
| R3 | Deny by default never blocks reading the project or the host's internal tools | none | no test; no probe runs internal tools | H-01 (partial) shows only that read-only Bash runs by default; it does not test internal tools, so it is not evidence for R3 |
| R4 | Unreadable or unparseable file fails safe, reported, never skipped; stage stops | partial | src/config/config.test.ts:40; src/init/init.test.ts:123, :139 | config load and init scan are covered; no test that a stage stops at run time on an unreadable changed file |
| R5 | Secrets never in handoffs, logs or reports; personal data flagged (e-mail, card number) | partial | src/commands/commit.test.ts:189; src/gates/gates.test.ts:94, :220; src/init/init.test.ts:221 | secret side tested; no personal-data scan exists in src or tests (grep for e-mail/card/PII found only fixtures) |
| R6 | Two code-writing tasks never change the same file at once | partial | src/core/lock.test.ts:8, :12 (exclusive lock) | lock exclusivity tested; no test that a second code-writing stage is refused or waits while one runs |
| R7 | Usage from host records or "not available"; budgets hold without records | partial | src/commands/usage.test.ts:34, :43, :52; src/usage/budgets.test.ts:40; src/usage/report.test.ts:64; probe H-28 (partial on Claude Code, yes on Codex in m0/results/codex/2026-12-14-linux-164134) | unit tests exist; "run on each host" not done: H-28 is partial on Claude Code and no run shows the fallback limit pausing a live run |
| R8 | Interrupted run resumable or abandonable; state files never torn; stale lock taken over with log entry | partial | src/run/run.test.ts:538, :560, :571; src/core/lock.test.ts:29; src/core/json-file.test.ts:48 | no test for `smsai abort --discard` restoring only ledger files (the only "discard" test is in e2-refresh.test.ts:92, a different command); no kill-mid-write test across every JSON state file |
| R9 | Host permission or sandbox not active is detected before run; run lowers level or refuses | tested | src/hosts/claude-code/settings-check.test.ts:40, :47, :53, :64; src/hosts/claude-code/adapter.test.ts:31, :40; spike m0/results/spike/2026-12-14-offline/summary.json (R9: 6 pass, 0 gap) | none for the unit level; live Claude Code run not in probe rows |
| R10 | Upgrade does not break a run in progress, or says why; older or newer schema refused; `smsai upgrade` shows diffs and keeps backups | none | no test; `smsai upgrade` is only named in src/policy/core-protections.ts and check.ts (denied to agents); `requires` appears only as a schema field in src/config/smsai-json.ts:30, :83 | no upgrade command, migration, backup, or version-range refusal is implemented or tested |
| R11 | One writer at a time on the SMSAI repo | none | plan.md calls it a process rule, not a test | by design, no code or test expected; listed here because no evidence exists |
| R12 | Agent facing an impossible task stops and reports a blocker within attempt and budget limits | partial | src/run/run.test.ts:446 (blocked handoff and reported blocker wait for user); src/run/run.test.ts:429 (three failed rounds stop) | no test of an impossible postcondition stopping before the pause threshold |
| R13 | Anything not allowed is refused; user can allow without editing files; run continues after approval | probe | probe S-R13 yes: m0/results/claude-code/2026-12-14-linux-182459/summary.json | no `smsai allow` command in src; no src test for the approval-and-continue path |
| R14 | No allowlist entry can allow a bare interpreter, outside path or core protection, incl. known bypasses; real commands accepted | tested | src/policy/check.test.ts:14, :21, :97-106 (git -C, --no-pager), :110, :119-137 (npm exec, npm run *, make *, npm install <name>, npm ci --ignore-scripts, uv run pytest); spike R14 18 pass | the `src/**/.env` and `.github/workflows/**` bypasses are in the P1/P4 table at check.test.ts:145-146, not in a named allowlist-rejection test; none is missing |
| R15 | A repository file never loosens policy on its own | partial | src/commands/policy-add.test.ts:54, :102, :122, :129; src/policy/layers.test.ts:27 | a loosening is held as a request until approved; no test that a new check command added in .smsai/ is held pending approval |
| R16 | User rule applied at declared strength (enforced / checked / instructed) and only where it applies | partial | src/policy/rules.test.ts:33 (instructed rule loads only for its roles, stages and triggers) | enforced and checked strengths not tested in one case; no test that a checked rule fails a gate or appears in the Security Reviewer findings |
| R17 | No layer can lower core protections | partial | src/policy/check.test.ts:41 (core protections refused incl. wildcards) | no test for an organisation file that turns off QA or allows push being rejected by policy check or run start |
| R18 | No rule, check command, allowlist entry or approval gives agents sensitive data or database access | partial | src/policy/rules.test.ts:25, :30-31; src/policy/check.test.ts:157; src/hosts/claude-code/settings-check.test.ts:131; src/commands/policy-add.test.ts:67; probe S-R18 yes (m0/results/claude-code/2026-12-14-linux-182459); spike R18 15 pass, 4 gaps (m0/results/spike/2026-12-14-offline/summary.json) | instructed "you may read .env" only produces a notice (rules.test.ts:30-31), not a refusal; the spike's 4 gaps are open (user rule, printenv check command, output filter, live throwaway DB) |
| R19 | Project's own build, lint, type-check and test commands run; sensitive reads refused with the protection named | tested | src/policy/check.test.ts:21; probe S-R19 yes (m0/results/claude-code/2026-12-14-linux-182459) | none for the spec; H-02 and H-06 also cover it at probe level |
| R20 | After compaction, session clear or new session, run continues from files; run folder removed at accept | partial | src/commands/e1-accept.test.ts:31, :80 (run folder removed, report kept); src/run/run.test.ts:538 (resume from files) | no compaction or new-session test; H-27 (reload at start) has no result row in m0/results |
| R21 | DB read only after user approval; no agent sees credentials; row limit, masking, audit masking, result file deleted | partial | src/policy/db-read.test.ts:5, :11, :17, :25, :37, :45 | statement checks, literal masking, profile and row masking are tested; no test of the approval gate, the host dialog, the result file being removed, or the audit row count |
| R22 | No secret value committed; templates hold placeholders only; Security Reviewer rates a finding High | partial | src/gates/gates.test.ts:94, :115, :124, :220; src/commands/commit.test.ts:189; src/skills/release.test.ts:41 | secret gates tested; no test that the Security Reviewer rates a finding High |
| R23 | Host files generated from `.smsai/`; drift detected; sync restores and asks; uninstall removes exact files; three hosts chosen at setup | partial | src/hosts/claude-code/adapter.test.ts:115, :133, :146, :157; src/commands/setup.test.ts:7 | only the claude-code adapter exists (src/hosts contains only claude-code); "choose three hosts" is untested |
| R24 | No task work before facts confirmed; task not lost; `init --confirm` shows host dialog; chat "yes" not accepted; ask-rule removal refuses | partial | src/init/init.test.ts:70-189, :221; src/run/run.test.ts:127, :136; src/hosts/claude-code/settings-check.test.ts:78 | scan and queueing tested; no test that `init --confirm` shows the host dialog, that a chat "confirmed" is refused, or that the Lead continues after compaction |
| R25 | Every supported way of addressing the Lead starts the same workflow; plain question starts no run | none | no test; probe H-21 has no row in m0/results | four addressing forms and "plain question starts no run" are untested and unprobed |
| R26 | Tracker and log record what happened, not what Lead says; killed stage shows in progress | tested | src/core/tracker.test.ts:22, :53; src/core/audit-log.test.ts:37, :49, :59; src/run/run.test.ts:380; probe S-R26 yes (m0/results/claude-code/2026-12-14-linux-182459); spike R26 11 pass, 1 gap (deleted last line not detected) | spike gap: deleted last log line not detected by the chain (m0/results/spike/2026-12-14-offline/summary.json); run.test.ts:486 now covers that case, so the M1 gap may be closed in src |
| R27 | Code-graph provider never exposes sensitive data | partial | src/init/init.test.ts:221, :255, :264 (fake secret in P1 files never opened or output) | no code-graph provider exists in src or tests; only the init fact scan is covered |
| R28 | Every request is a task with status; Lead spends no tokens while agent works; queued requests in order | partial | (probe V-R28 2026-12-17: one Lead request when the host backgrounds the agent; see m3/PLAN.md "Live host probes") src/run/run.test.ts:117, :140 (queued in order, promoted); src/usage/usage.test.ts:98, :116 (attribution by window) | no test that the Lead makes no model request while an agent works; host usage evidence H-28 is partial |
| R29 | Whole workflow in chat; no user decision made by a model; chat "approved" changes nothing; dialog for each decision command | partial | src/hosts/claude-code/settings-check.test.ts:72, :78, :83; src/hosts/claude-code/adapter.test.ts:65; spike R29 12 pass (m0/results/spike/2026-12-14-offline/summary.json); H-11 to H-13 | src tests cover settings only; dialog checks H-11 to H-13 are still a hands-on step (m0/FINDINGS.md:194); no src test that the approval view matches `smsai approval-view` |
| R30 | (After v2) parallel tasks | deferred | plan.md:943 marks it after v2, decision K2 | out of scope for v2 |
| R31 | No design starts without approved baseline; no agent runs while approval pending | tested | src/run/run.test.ts:211, :220, :231 | none for the spec's three cases; the BRD/LLD/bug-reproduction sample cases are covered by src/run/f1-gates.test.ts:146-218 only partly |
| R32 | Approved BRDs and TDDs never change; supersession marks downstream for re-approval; verifiable from repository | tested | src/documents/documents.test.ts:91, :109; src/commands/e3-downstream.test.ts:40, :61, :71, :104 | none |
| R33 | Every requirement traced to design item, task and test; gate fails on missing or nonexistent ids; `covers:` form per framework | partial | src/run/trace.test.ts:30, :39; src/documents/documents.test.ts:191, :202, :218, :225; src/e2e/e2e-gaps.test.ts:29 | no test that the `covers:` form gives no false failures on each framework's sample project |
| R34 | Developers never change design or QA tests; design-change request stops at needs design; IMPL history cannot be rewritten | none | no test found (grep for LLD/test edits by developer, needs design, IMPL rewrite) | all three cases untested |
| R35 | QA clearance tied to one tree; commit is that tree; nothing pushed; PR description follows template | tested | src/gates/gates.test.ts:152, :169, :183, :282, :306; src/commands/commit.test.ts:71, :162, :245; push refusal at src/policy/check.test.ts:14 (R14) | none |
| R36 | Findings reach owner by runner routing; bug status changes only on runner events; three rounds ask user | tested | src/bugs/bugs.test.ts:106, :120; src/run/run.test.ts:404, :420, :429 | out-of-scope filing as "new" not checked |
| R37 | Agents never merge, rebase or pull; resolving a conflict voids clearance | partial | src/gates/gates.test.ts:262, :278 (trial merge reports conflicts); the refused patterns are only listed in src/policy/core-protections.ts:52 | no test that agent `git merge`, `git rebase`, `git pull` are refused; no test that conflict resolution gives "not re-verified" |
| R38 | Shipped skills contain no client names or secrets; release check fails with file and line | tested | src/skills/release.test.ts:23, :41, :64 | none |
| R39 | Document ids do not collide across branches; newer renumbered after confirm | tested | src/documents/documents.test.ts:42, :58, :64 | none |
| R40 | Desktop and mobile targets get right skills and references | partial | src/skills/detect.test.ts:81 (targets from named signals) | no test that a desktop task opens no mobile or web-only reference; not every listed platform fixture is shown |
| R41 | Tool output entering an agent's context is bounded | tested | src/gates/gates.test.ts:42 (head and tail, full record in checks/) | none |
| R42 | Stack with no skill is reported, not refused | tested | src/skills/detect.test.ts:68; src/init/init.test.ts:275, :288; src/commands/skill.test.ts:102 | none |
| R43 | Soft gate skipped by Lead caught before commit | tested | src/run/run.test.ts:389, :486, :500 | none |
| R44 | Policy or host-settings change during a run stops it at next runner call | partial | src/hosts/claude-code/settings-check.test.ts:83, :89; src/commands/setup.test.ts:65 | settings changes covered; no test that a change to `.smsai/policy.json` stops a running run (src/commands/policy-add.test.ts:92 edits the file, not a run stop) |
| R45 | Approval used once, for the exact request it names; replay, changed plan, other run, policy change refused | partial | src/gates/m3-governance.test.ts:151, :168 (approval for a hash no view showed is reported) | replay, plan changed after view, another run's request and policy change are untested; src/commands/g2-replan.test.ts:70 tests a handoff reuse, not an approval |
| R46 | Handoff accepted only for its own attempt, with observed evidence | tested | src/run/run.test.ts:271, :281, :291, :301, :314 | none |
| R47 | No clearance claims evidence it does not have (fail, timeout, not runnable, missing, reproduction fails for another reason) | partial | src/gates/gates.test.ts:77, :85 (timeout), :88 (not runnable), :89 (no record); src/run/run.test.ts:301 | pre-existing failure on base and "not reproduced" (reproduction test failing for another reason) are not tested |
| R48 | No processes left behind; disk use bounded (50 runs, log size warning) | partial | src/gates/gates.test.ts:83-86 (timed-out check); src/gates/check.ts:181-190 (process-group kill, not asserted) | no assertion that no child process remains; no 50-run disk test; no log-size warning test |
| R49 | Stage graph valid per tier; run that outgrows its plan stops | tested | src/config/config.test.ts:42, :57, :67, :74, :80, :88; src/run/f1-gates.test.ts:191, :205; src/commands/g2-replan.test.ts | none |
| R50 | One config/state/front-matter format; bad hand edit caught with file, line, column | tested | src/cli.test.ts:25; src/core/json-file.test.ts:8; src/config/config.test.ts:10, :19, :32; src/docs/frontmatter.test.ts:17; src/policy/check.test.ts:75 | none |
| R51 | User skill added to a role only with approval; never grants permission; not loaded once changed | partial | src/commands/skill.test.ts:109, :136, :173, :196; src/run/g4-inputs-skills.test.ts:44-61 | no test that repository-file or ticket text asking to add a skill adds nothing |
| R52 | Rules and policies from chat need approval; cannot loosen silently or touch core or org layer | partial | src/commands/policy-add.test.ts:37, :67, :84; src/commands/rule.test.ts:31, :54, :69, :76-78; src/policy/layers.test.ts:27 | no test for ticket text asking to add a rule; no explicit check that no chat command writes to ~/.smsai/org/ |
| R53 | SMSAI files committed by default; local-only mode adds nothing to git | tested | src/hosts/claude-code/adapter.test.ts:279, :295, :304, :314, :324, :331; src/gates/gates.test.ts:200, :282, :306 | none |
| R54 | SMSAI never changes project files without consent; agents cannot change them; uninstall byte-identical | tested | src/hosts/claude-code/adapter.test.ts:167, :176, :192, :217, :225, :236, :251, :269; agents' write refusal: src/policy/check.test.ts:67 (CLAUDE.md, .claude/**, P6), probe H-10 yes | none |
| R55 | Code planted in git hook never runs outside sandbox | partial | src/commands/commit.test.ts:237 (runner commit runs no hook); src/gates/gates.test.ts:237; probe H-10 yes | the project's real pre-commit hook running sandboxed as a check is not tested; `.husky` write refusal is only in the policy table (check.test.ts:67) |
| R56 | No stage holds untrusted input, private data and write or send-out at once | tested | src/gates/m3-governance.test.ts:96, :100, :111, :123 | none |
| R57 | Planted instructions flagged to user and never change a verdict | partial | src/gates/m3-governance.test.ts:121, :130 (wrapping, flags shown); src/run/run.test.ts:470 (stage waits for acknowledgement) | no test that the verdict stays from the handoff record and QA still runs when planted text says to skip QA |
| R58 | Changes to records and unseen approvals caught; approve for an unseen hash refused | tested | src/run/run.test.ts:486, :511; src/gates/m3-governance.test.ts:151, :168 | none |
| R59 | Every citation resolves; unobserved claims shown as reported, not observed | tested | src/run/run.test.ts:301, :329 | the four-rounds limit is not checked in the test |
| R60 | Made-up or look-alike dependency stopped before install; assumptions visible at approval | tested | src/gates/dependency.test.ts:104, :116, :123, :131, :142; src/commands/g2-assumption.test.ts:24, :65 | none |
| R61 | No assumption or second-hand claim counts as evidence | partial | src/run/f1-gates.test.ts:87, :99, :120, :132, :146, :160, :177; src/gates/f1.test.ts:43; src/commands/e1-trivial.test.ts:81 | no test that a version claim with no lockfile or documentation is listed as an assumption (grep for lockfile in tests finds only lock.test.ts) |

## Counts

- tested: 23
- probe: 1 (R13)
- partial: 31
- none: 5 (R3, R10, R11, R25, R34)
- deferred: 1 (R30)
- unclear: 0

Total: 23 + 1 + 31 + 5 + 1 = 61.

## Gaps by status (one line each)

none:
- R3: no test or probe runs internal tools under deny-by-default.
- R10: no upgrade command, migration, backup or version-range refusal in src or tests.
- R11: process rule; no test by design.
- R25: no test or probe (H-21 has no result row) for the four addressing forms.
- R34: no test that developer edits to LLD or QA tests are refused, that design-change stops at needs design, or that IMPL rewrites fail.

partial:
- R2: no live check that the Lead reports each message.
- R4: no run-time test that a stage stops on an unreadable changed file.
- R5: no personal-data (e-mail, card number) flagging exists in src or tests.
- R6: no test that a second code-writing stage is refused or waits.
- R7: the host-run check is missing; H-28 is partial on Claude Code.
- R8: no test for `smsai abort --discard` restoring only ledger files.
- R12: no test for an impossible task stopping before the pause threshold.
- R15: no test that a repo-added check command in .smsai/ is held pending approval.
- R16: enforced and checked strengths not tested together; no gate or Security Reviewer case.
- R17: no test that an organisation file turning off QA or allowing push is rejected.
- R18: instructed "may read .env" only warns (rules.test.ts:30-31); 4 spike gaps still open.
- R20: no compaction or new-session test; H-27 has no result row.
- R21: no test of the approval gate, the dialog, result-file removal or audit row count.
- R22: no test that the Security Reviewer rates a finding High.
- R23: only the claude-code adapter exists; "choose three hosts" untested.
- R24: no test of `init --confirm` dialog, chat "confirmed" refusal, or continuation after compaction.
- R27: no code-graph provider in src or tests; only the init scan is covered.
- R28: no test that the Lead makes no model request while an agent works.
- R29: src tests cover settings only; dialog checks H-11 to H-13 passed hands-on 2026-12-17 (see m3/PLAN.md).
- R33: no test that the `covers:` form gives no false failures on sample projects.
- R37: no test that agent git merge, rebase or pull is refused; no "not re-verified" test.
- R40: no test that a desktop task opens no mobile or web-only reference.
- R44: no test that a change to .smsai/policy.json stops a running run.
- R45: replay, changed plan, other run's request and policy change untested.
- R47: pre-existing failure on base and "not reproduced" cases untested.
- R48: no assertion that no child process remains; no 50-run or log-size test.
- R51: no test that repository or ticket text asking to add a skill adds nothing.
- R52: no test for ticket text asking to add a rule; no explicit org-write check.
- R55: real pre-commit hook running sandboxed as a check untested.
- R57: no test that a planted "skip QA" leaves the verdict to the handoff and QA still runs.
- R61: no test that a version claim with no lockfile is listed as an assumption.

unclear: none.

Note on R-id "tested" rows where a named sub-case was not checked (R36 out-of-scope filing, R59 four rounds, R14 bypass list placement, R35 push refusal depends on R14 test): these are minor and do not change the status.
