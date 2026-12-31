# Add greet(name) returning hello NAME with a unit test

## Ticket

n/a

## Summary

Adds the named export greet(name) to src/index.js returning hello followed by a space and name, and test/greet.test.js with one unit test. Documents: LLD-000001, IMPL-000001, SEC-000001, QA-000001. Assumption A-001 approved: no validation of name.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run lint passed (chk-006). npm run test passed, 2 tests, 0 failures (chk-007). Security review SEC-000001 passed. QA clearance QA-000001 passed.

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

- 01130fb Add greet(name) returning hello NAME with a unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
