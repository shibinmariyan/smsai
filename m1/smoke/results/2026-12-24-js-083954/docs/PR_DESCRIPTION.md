# Add greet(name) returning hello NAME with unit tests

## Ticket

n/a

## Summary

Adds greet(name) to src/index.js. Returns the string hello followed by the name; throws TypeError for non-string input. Adds unit tests in test/index.test.js. hello() is unchanged.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run lint passed. npm run test passed, 5 of 5 tests. Security review passed; QA cleared the staged tree.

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

- 51d4879 Add greet(name) returning hello NAME with unit tests

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
