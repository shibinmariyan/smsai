# Implementation handoff, att-b62849da (T-0001)

## Done
- `src/greet.js` (new): `export const greet = (name) => \`hello ${name}\`;` (`src/greet.js:1`).
- `test/greet.test.js` (new): one test `greet returns hello NAME` asserting `greet('NAME')` equals `'hello NAME'` (`test/greet.test.js:5-7`).
- `docs/impl/IMPL-000001.md` (new): status, decisions, verification, limitations.
- Not changed: `src/index.js`, `test/index.test.js`, `package.json`.

## Evidence
- chk-001 `npm run lint`: passed on staged tree de64cbd3.... Observed. The lint script only checks `src/index.js` (`package.json:7`), so it does not cover the new files.
- chk-002 `npm run test`: passed, 2 of 2 tests on the same staged tree. Observed. The glob `test/*.test.js` (`package.json:6`) picks up the new test file.

## Open items for the Lead (not decided here)
- Q-001: the request has no criterion id, so the test has no `covers:` comment. The Lead or user should supply the id.
- Q-002: behaviour for a non-string `name` is unspecified; the code interpolates as given.

## For the next stage
- Review should check that `greet` matches the LLD interface and that the test covers the request. Nothing else is pending.
