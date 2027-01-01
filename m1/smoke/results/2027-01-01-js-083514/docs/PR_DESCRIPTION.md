# Add greet(name) returning hello NAME with unit test

## Ticket

n/a

## Summary

Adds an exported greet function in src/index.js that returns hello followed by the name, and a unit test in test/greet.test.js covering the new function and the existing hello export. Review: security pass (SEC-000001 round 2), QA pass (QA-000001 round 2).

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run lint passed. npm run test passed, 4 of 4 tests, on the final staged tree.

## Notes for reviewer

Local trial merge into main: clean (a local check; the remote may have moved).

## File changes

7 file(s) changed:

- `docs/impl/IMPL-000001.md` (added)
- `docs/impl/IMPL-000002.md` (added)
- `docs/lld/LLD-000001.md` (added)
- `docs/qa/QA-000001.md` (added)
- `docs/security/SEC-000001.md` (added)
- `src/index.js` (modified)
- `test/greet.test.js` (added)

## Commits

- 0c48e73 Add greet(name) returning hello NAME with unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
