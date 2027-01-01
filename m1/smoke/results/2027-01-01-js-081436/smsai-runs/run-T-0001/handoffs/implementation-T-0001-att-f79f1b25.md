# Implementation handoff, att-f79f1b25 (QA-R1-F1 fix)

Status: blocked, not submitted. The stage input lines are missing.

## Done
- `test/index.test.js:5`: added the comment line `// covers: T-0001.AC3` directly above `test('hello', ...)`. Nothing else in the `hello` test changed (`test/index.test.js:6-8`).
- `src/index.js` was not edited in this attempt. `src/index.js:1` (`hello`) and `src/index.js:3` (`greet`) match LLD-000002.
- `docs/impl/IMPL-000002.md` written from the IMPL template; it says the design used is LLD-000002.
- Staged by name: `test/index.test.js` and `docs/impl/IMPL-000002.md`.

## Evidence
- `smsai check -- npm run lint`: chk-008 passed on staged tree 7bf02220f74c2aade37e4da9ace7163c16ce75ad874823ba76582ef874e80cb6.
- `smsai check -- npm run test`: chk-009 passed on the same tree; 2 tests, 2 pass, 0 fail.

## Open item
- The `inputs` array needs the `ref` and `sha256` lines that `smsai stage start implementation` printed for att-f79f1b25. They were not in my context and I did not guess them. I did not submit the handoff, so the attempt is not used up. Once the lines are supplied, the record is updated with them, the outcome is set to `done`, and it is submitted with `smsai handoff check docs/handoffs/implementation-att-f79f1b25.json`.

## Owners
- None for other roles.
