# Add greet(name) returning hello name

## Ticket

T-0001

## Summary

Adds an exported greet(name) to src/index.js that returns the string hello followed by name, next to the existing hello export, and a unit test for it in test/index.test.js. Covers LLD-000001 criteria C-1 to C-3; security review SEC-000001 passed with one informational finding; QA-000001 cleared the tree.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run test (node --test test/*.test.js) passed on the cleared tree: 2 of 2 tests, hello and greet. npm run lint passed. Checks chk-004 and chk-005.

## Notes for reviewer

Local trial merge into main: clean (a local check; the remote may have moved).

## File changes

7 file(s) changed:

- `docs/handoffs/SEC-000001.md` (added)
- `docs/impl/IMPL-000001.md` (added)
- `docs/lld/LLD-000001.md` (added)
- `docs/qa/QA-000001.md` (added)
- `docs/security/SEC-000001.md` (added)
- `src/index.js` (modified)
- `test/index.test.js` (modified)

## Commits

- d97320e Add greet(name) returning hello name

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
