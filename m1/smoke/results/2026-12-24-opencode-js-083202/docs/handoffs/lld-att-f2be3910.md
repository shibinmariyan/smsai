# LLD handoff (T-0001)

## Done

Wrote `docs/lld/LLD-000001.md` for the single small-tier implementation task named in plan stage 2 ("Implementation — implement greet(name) and add a unit test", owner Developer 1). It defines AC-1 (`greet(name)` returns `'hello <name>'`), AC-2 (unit test asserting the return value), and AC-3 (no regression), maps each to a planned test, and specifies files, signatures, error handling, configuration, must-not-change boundaries, decisions, and risks. No assumptions, no open questions.

## Evidence

- Request text: `.smsai/tasks.json:28`; plan stages/owners: `.smsai/plans/29706ad6777c4d0eefeb3fc395d6962c07bef36d3b2c4fa914278de742fb60d4.md:1-15`.
- Existing code and test conventions: `src/index.js:1`, `test/index.test.js:1-7`, `package.json:4-8` (ESM, `node:test`, `node --test test/*.test.js`, `node --check src/index.js`).
- Baseline checks observed: `smsai check -- npm run lint` and `smsai check -- npm run test` both passed (`chk-001`; 1 test passing). Design-stage checks only; implementation will re-run them.

## Next stage

Developer 1 implements `export const greet = (name) => \`hello ${name}\`;` in `src/index.js` and adds a `test('greet', ...)` case in `test/index.test.js`, then runs the confirmed lint and test checks. Approval of the LLD belongs to the user.
