# Implementation handoff, T-0001, attempt att-43cad737

## Done

- `src/index.js:2` adds `export const greet = (name) => 'hello ' + name;` (LLD-000001, Interfaces). Line 1 (`hello`) is unchanged.
- `test/index.test.js:3` imports `{ hello, greet }`. `test/index.test.js:9-12` adds the `greet` test, marked `covers: AC-1`. Lines 5-7 (the `hello` test) are unchanged.
- `docs/impl/IMPL-000001.md` is the IMPL status document for this LLD.

## Evidence (observed, this attempt)

- `chk-003`: `smsai check -- npm run lint` passed (`node --check src/index.js`).
- `chk-004`: `smsai check -- npm run test` passed. `node --test test/` reports 2 tests, 2 pass, 0 fail (`hello`, `greet`).

Criteria:
- AC-1: `greet('world')` returns `'hello world'`. Covered by the `greet` test, observed in `chk-004`.
- AC-2: `hello` unchanged. Its existing test passes in `chk-004`.
- AC-3: `npm run test` and `npm run lint` exit 0 (`chk-004`, `chk-003`).

## Staging check

- Not observed in this attempt. The git status and staged-diff calls were refused earlier, and the coordinator instructed that no git command be run. The staged set was not confirmed here.

## Assumptions

- A-001 (from LLD-000001): `greet` does no argument validation. Not verified by a test. Open for the user to accept or reject.

## Open items

- None from the implementation. The staging confirmation above is outstanding.
