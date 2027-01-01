# Add greet(name) returning hello NAME with unit test

## Ticket

n/a

## Summary

Adds the exported greet function to src/index.js, which returns the string hello followed by the name, and unit tests for it in test/index.test.js. Covers T-0001 acceptance criteria AC1 to AC3.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run lint and npm run test pass on the cleared tree: 2 of 2 tests. Security review and QA passed on the same tree. Type check is not in the project facts and was not run.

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
- `test/index.test.js` (modified)

## Commits

- d3ca853 Add greet(name) returning hello NAME with unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
