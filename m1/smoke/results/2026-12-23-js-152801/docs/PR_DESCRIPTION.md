# Add greet(name) function with unit test

## Ticket

n/a

## Summary

Adds greet(name) in src/index.js returning 'hello <name>', with a unit test in test/index.test.js. Non-string input is not validated (greet() returns 'hello undefined').

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run test: 2 tests, 0 failures. npm run lint: passed. Secret scan: clean. Security review and QA passed.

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

- 3a131d2 Add greet(name) function with unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
