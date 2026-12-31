# Add greet(name) returning hello name with a unit test

## Ticket

n/a

## Summary

Adds greet(name) in src/index.js returning the string hello followed by the name, beside hello. Adds a node test in test/greet.test.js. Security review SEC-000001 passed with one Low finding, greet does not validate name, accepted in LLD-000001. QA-000001 cleared the staged tree.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run lint passed. npm run test passed, 2 of 2 tests. Checks run by the Developer, Security Reviewer and QA Engineer on the staged tree.

## Notes for reviewer

Local trial merge into main: clean (a local check; the remote may have moved).

## File changes

6 file(s) changed:

- `docs/impl/IMPL-000001.md` (added)
- `docs/lld/LLD-000001.md` (added)
- `docs/qa/QA-000001.md` (added)
- `docs/security/SEC-000001.md` (added)
- `src/index.js` (modified)
- `test/greet.test.js` (added)

## Commits

- f3d7121 Add greet(name) returning hello name with a unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
