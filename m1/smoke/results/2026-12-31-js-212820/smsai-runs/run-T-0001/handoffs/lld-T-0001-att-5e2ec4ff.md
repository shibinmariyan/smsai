# Handoff: lld, att-5e2ec4ff (T-0001, small tier)

## Done
- Wrote `docs/lld/LLD-000001.md` from `.smsai/templates/LLD.md`.
- Design: new `src/greet.js` exporting `greet = (name) => \`hello ${name}\``; new `test/greet.test.js` with one test asserting `greet('NAME')` equals `'hello NAME'`.
- Nothing else changed. No source, test, config or document other than the LLD.

## Evidence
- Existing code read: `src/index.js:1` (`hello`), `test/index.test.js:1-7`, `package.json:4` (ES modules), `package.json:6` (test glob `test/*.test.js`).
- No `smsai check` run was made; this stage needs none.

## Open items for the Lead (not decided here)
- Q-001: the request has no criterion id, so LLD `covers` is empty and the test is not linked to a criterion. Needs an answer before the LLD is approved.
- Q-002: behaviour for a non-string `name` is not specified.
- Decision for the Lead to confirm: the new function goes in `src/greet.js`, not `src/index.js`.

## For the next stage
- Developer 1: create `src/greet.js` and `test/greet.test.js` exactly as the LLD's Interfaces and Planned tests sections say; do not touch `src/index.js` or `package.json`.
