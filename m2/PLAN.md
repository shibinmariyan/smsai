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
| S3 | Install by detection from the facts (R40, R42): `detected_by` and `triggers.paths`, platform targets, "no stack skill for <stack>", older-major-version flag (rule 6) | `src/skills/` | Not started |
| S4 | Per-host sync of skills and per-agent skill lists (Claude Code); the `smsai.json` `skills` schema | `src/hosts/claude-code/`, `src/config/` | Not started |
| S5 | Release check (R38) and user skills from the chat (R51: `smsai skill add|remove`, on the ask list) | `src/skills/`, `src/commands/skill.ts` | Not started |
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

## Open items (need a decision or verification before release)

- The 25 `written_for` version claims are unverified (see above).
- Drafts with no source in the plan: the severity scale and pass rule in `security-review`, and the non-security
  severity scale in `bug-report`. They need the user's approval, or a section 3 rule to cite.
- `handoff` describes the control record from section 3 in prose; check it against what `smsai handoff check` validates.
- Not written: topic-skill references (section 5 names the families, not the content); the UI and graphics group
  (`ui-styling`, `ui-animation-graphics`, `ml-in-apps`), which the M2 row does not name; other stacks (decision S4).
- `owner` is the placeholder `smsai`.
