# Add greet(name) returning hello NAME with unit test

## Ticket

n/a

## Summary

Adds greet(name) to src/index.js, returning the template string hello plus the name. Adds one test in test/index.test.js covering the return value. Design in LLD-000001, implementation in IMPL-000001, security review SEC-000001 passed, QA clearance in QA-000001.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run lint and npm run test passed on the staged tree, 2 of 2 tests, run by the developer and by QA.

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

- eebe376 Add greet(name) returning hello NAME with unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
