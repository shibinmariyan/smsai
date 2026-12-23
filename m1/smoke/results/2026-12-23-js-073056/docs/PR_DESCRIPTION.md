# Add greet(name) returning hello name

## Ticket

T-0001

## Summary

Adds greet(name) to src/index.js, returning the string hello followed by the name, with a unit test in test/index.test.js. Design in docs/lld/LLD-000001.md; open assumption A-001: a missing or non-string name is not validated and gives hello undefined.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run test: 2 tests, 2 pass (chk-004). npm run lint: pass (chk-005). Security review SEC-000001 passed; QA-000001 cleared the tree.

## Notes for reviewer

Local trial merge into main: clean (a local check; the remote may have moved).

## File changes

6 file(s) changed:

- `docs/impl/IMPL-000001.md` (added)
- `docs/lld/LLD-000001.md` (added)
- `docs/qa/QA-000001.md` (added)
- `docs/security/SEC-000001.md` (added)
- `src/index.js` (modified)
- `test/index.test.js` (modified)

## Commits

- aee2a2c Add greet(name) returning hello name

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
