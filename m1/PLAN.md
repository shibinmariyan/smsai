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
