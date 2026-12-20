# M2 — Skills: work breakdown

Source: `plan.md` section 11 (M2 row) and section 5 "Shared skills". Started 2026-12-16, alongside the end of M1, on
content only: skill files live under `templates/skills/`, which no M1 package touches.

## Rules

- Same as `m1/PLAN.md`: each package owns its folders; the integrator reviews, records choices here, commits.
- No guesswork: a claim that cannot be traced to a source is marked as such, not presented as fact.

## Packages

| Package | Scope | Owns | Status |
|---|---|---|---|
| S1 | Process skills, stack references for Python and JS/TS, infra and topic skills (content) | `templates/skills/` | Done (content); see open items |
| S2 | Skill loader and validator: front matter, size targets, listed references exist, `handoff` the only always-on skill; doubles as the S3 CI token check | `src/skills/` | Done |
| S3 | Install by detection from the facts (R40, R42): `detected_by` and `triggers.paths`, platform targets, "no stack skill for <stack>", older-major-version flag (rule 6) | `src/skills/` | Done |
| S4 | Per-host sync of skills and per-agent skill lists (Claude Code); the `smsai.json` `skills` schema | `src/hosts/claude-code/`, `src/config/` | Done; host format unverified (H-23 to H-25 not probed) |
| S5 | Release check (R38) and user skills from the chat (R51: `smsai skill add|remove`, on the ask list) | `src/skills/`, `src/commands/skill.ts` | Done (wiring gaps below) |
| S6 | Content check: every skill named on an agent card exists | `src/content/` | Done |

## Choices

| Package | Choice | Basis |
|---|---|---|
| S1 | Each skill is `templates/skills/<name>/SKILL.md` with `references/<ref>.md`, `---json` front matter (`schema`, `name`, `description`, `version`, `owner`, `triggers`; stack and infra skills add `detected_by`, `references`) | Section 5 "standard `SKILL.md` folder format"; section 6 (JSON, nothing parsed from YAML); matches `templates/agents` |
| S1 | Process skill bodies follow the stage contract parts: overview, inputs, procedure, postconditions, forbidden actions, needed from the user | Section 5 rule 7 |
| S1 | `handoff` is the only always-on skill and records its cost | Section 5 |
| S1 | 13 process skills, `stack-python` (5 references), `stack-js-ts` (9), `infra-containers` (3), `infra-iac` (4), `infra-ci-cd` (4), 12 topic skills with bodies only; all under the size targets by a characters/4 estimate (bodies 346–993, references 186–440 tokens) | Section 5 targets; estimate, not a tokenizer count |
| Review | Every reference carries `"verified": false` with a note: its `written_for` framework versions were written from the model's knowledge and not checked against release notes | Section 5 rule 6; the no-guesswork rule. The release check (S5) should refuse unverified references |
| S2 | Errors: missing or mistyped front matter, body over 2,000 or reference over 3,000 estimated tokens, unlisted or missing references, `always_on` on any skill but `handoff`, `handoff` body over its own stated 1,000-token cost, description not starting "Use". Warnings: description outside ~30–60 tokens, "Use at/before" instead of "Use when", unknown keys. Shipped skills: 0 errors, 10 warnings | Section 5 targets ("<" is a limit, "~" is a guide) |
| S2 | The S5 release check will treat any `"verified": false` reference as a failure | The no-guesswork rule; section 5 rule 6 |
| S6 | Skills named on agent cards (backticked names and patterns in `## Skills`) must exist; `PLANNED_SKILLS` lists the nine catalog skills not shipped yet, and a test fails when one ships so the list shrinks | Section 5 catalog. Cards' prose mentions ("every topic skill") are not checked |
| S3 | `smsai skill suggest` (read-only, needs confirmed facts) suggests stack skills by `detected_by`, infra and topic skills by `triggers.paths`; process skills are fixed, never suggested; "no stack skill for <stack>"; platform targets only from the signals section 5 names; `skill confirm --hash` (a P6 decision, on the ask list) records `skills.installed`, `facts_sha256` and `targets` in `smsai.json` | Decision S1 (the user confirms); section 5. The `smsai.json` location is a choice: the plan only marks `skills` as config |
| S3 | Rule-6 flag only when the project's declared major (from `^`, `~`, exact, `==`, `~=` ranges) is above every major the reference was written for; otherwise "unknown". The reference-to-dependency name map is a choice | Section 5 rule 6; no guessing of versions |
| S5 | `smsai skill release-check` fails on validator errors, any unverified reference, secret hits, and deny-list hits (findings by file and line, never the term); the deny list is a file argument, missing is a warning unless `--require-deny-list` | R38; the plan names no deny-list path |
| S5 | `skill check` / `skill add --hash` / `skill remove` (R51): add refuses pack-name collisions, secrets, P1 paths, oversize, symlinks and extra files, writing nothing; roles and sha256 recorded under `smsai.json` `skills.user`; risky text is a notice | R51; section 5 "Adding your own skills" |
| S4 | Skills are generated to `.claude/skills/smsai-<name>/SKILL.md` (+ `references/`), YAML front matter written as text from the JSON; triggers appended to the description; agent definitions get a `skills:` list of only the skills their card names (patterns expand to installed skills; `handoff` for all; user skills by role). The 13 process skills are always generated. All through `generated.lock`; local mode excludes each file | **Unverified inference**: M0 has no Claude Code skill result (H-23 to H-25 not probed). Location, the `skills:` field and whether it preloads full bodies (cost against the section 5 target) must be probed before 2.0.0 |
| S4 probe | Claude Code 2.1.339, model haiku, 2026-12-16 (evidence `m0/results/claude-code/2026-12-16-linux-174009`): K-01 yes (a project skill loads for a matching task), K-02 yes (not loaded for an unrelated task). K-03 was judged "no", but the host ran the sub-agent in the background: the Agent tool returned "launched" and the answer came in the sub-agent's own events. Those show the run's random code word with 0 tool uses and 0 Skill calls, so the `skills:` field preloads full bodies. The judge now reads the sub-agent events and task_notification; the re-run (`2026-12-16-linux-174252`) records K-03 yes | Consequence: each listed skill's body counts against the agent's token budget at start (section 5), so an agent lists only the skills its card names (the S4 choice holds). H-23 to H-25 remain unprobed |
| S4 | `smsai.json` `skills` is schema-checked (installed, facts_sha256, targets, user); unknown keys are refused | Section 6 (JSON with schemas) |
| G3 | doctor reports a changed or missing user skill as a warning (it is skipped, not a broken install); `skill add` and `skill remove` run sync, which rewrites only changed files, so in effect only that role's agent file and the skill's host files change | Section 5 "Changes" (a changed skill is not loaded; the report names it) |
| G3 | Pack skills are read from the installed package, not copied into `.smsai/skills/` | Section 5 copies only user skills; a copy would go stale without `smsai upgrade`. Teammates on different package versions may generate different pack skills until upgrade exists |
| G3 | `skill confirm` runs sync after recording (as add and remove do); output lists the confirmed skills then the sync actions; exit 1 if sync stops on a conflict | Section 5 "runs `smsai sync`"; same helper as add/remove |
| R38 CI | `.github/workflows/ci.yml` runs typecheck and `npm test` on push and pull request, and `smsai skill release-check` on version tags only (review: it gates releases, so unverified references in progress must not turn every push red), no secrets, read-only token. The deny list is not committed (plan: kept in the maintainer's local configuration); the maintainer's local release run passes `--deny-list <file> --require-deny-list`. No empty list file is committed: it would report the list as checked | Section 5 / R38 "list is kept in the maintainer's local configuration, not in the repository"; an empty committed file would be a false pass |

## Open items (need a decision or verification before release)

Status reviewed 2026-12-20 against the code and `smsai skill release-check` (passes: every reference verified).

Closed since 2026-12-16:
- `written_for` claims: all references verified; the last three (Kubernetes deprecations, NestJS 12 only because NestJS
  publishes no support policy, SQLAlchemy async lazy loads and `pool_pre_ping`) checked 2026-12-20, sources in each note.
- `handoff` now gives the exact control record, its path (`docs/handoffs/`) and the submit command, matching what
  `smsai handoff check` validates (commit `5987942`).
- `skill add`, `remove` and `confirm` run sync; doctor reports skipped user skills; run start verifies user skills and
  the final report lists them (G3, G4).
- Claude Code skill probes: K-01 to K-03 yes (2026-12-16); H-23 no (skills are generated into `.claude/`, not read from
  `.smsai/`), H-24 yes, H-25 yes (2026-12-17, `m0/FINDINGS.md`). S4's format is verified on Claude Code.

Still open:
- Topic-skill references are not written: section 5 names the families, not the content. Topic skills ship bodies only.
- Not in the M2 row, so not built: the UI and graphics group (`ui-styling`, `ui-animation-graphics`, `ml-in-apps`) and
  other stacks (decision S4, after M3).
- `owner` is the placeholder `smsai` in every skill.
- Per-teammate approval of user skills (section 5) is not built; today one approval in `smsai.json` covers everyone.
- Platform targets and dependency versions are recomputed at `suggest` time, not stored in `facts.json` (choice).
- R38: the deny list stays in the maintainer's local configuration; CI runs the release check on tags without it, and
  the maintainer's local release run passes `--deny-list <file> --require-deny-list`.
