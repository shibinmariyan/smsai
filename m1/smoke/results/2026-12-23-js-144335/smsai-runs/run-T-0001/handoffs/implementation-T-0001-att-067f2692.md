# Implementation handoff, att-067f2692 (T-0001, LLD-000001)

## Done
- `greet(name)` added as a named export in `src/index.js:3`: `hello ${name}`.
- Unit test added in `test/index.test.js:11-13` with `// covers: LLD-000001.C1`. The import now includes `greet`. The `hello` test is unchanged.
- IMPL record `docs/impl/IMPL-000001.md` written and staged.

## Evidence (observed)
- chk-001: `npm run test`, passed, 2 of 2 tests pass. Staged tree `578eb4fe3bf739f8b36fc2cffb2f43b58907e5c12af31759bc9ac78c0e1d36a6`.
- chk-002: `npm run lint`, passed, same staged tree.

## Deviation
- LLD-000001 names `node --test test/*.test.js`, which is not a confirmed project command. The Lead directed use of `npm run test` (which runs the same test glob). The LLD was not changed. Recorded in IMPL-000001 as a design-change request.

## Open items
- None from this stage.

## Input note
- The input ref is written as `docs/lld/LLD-000001.md`, the path in the Lead's message (`lld|request docs/lld/LLD-000001.md`). The sha256 is the one the Lead gave. If the runner printed a different ref form, the submit will reject it.
