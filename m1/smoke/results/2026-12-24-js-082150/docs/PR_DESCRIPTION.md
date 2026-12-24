# Add greet(name) returning hello NAME with unit tests

## Ticket

T-0001

## Summary

Adds greet(name) in src/index.js returning hello followed by the name as given (A-001), and a missing name gives hello undefined (A-002). Tests added in test/index.test.js. Design LLD-000001, TDD-000001. Implementation IMPL-000001 and IMPL-000002, security review SEC-000001, QA QA-000001.

## Type of change

- [ ] Bug fix
- [x] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run lint passed. npm run test passed, 4 tests, 0 failures, on the cleared tree. Secret scan passed. Assumptions A-001 and A-002 still await user confirmation.

## Notes for reviewer

Local trial merge into main: clean (a local check; the remote may have moved).

## File changes

8 file(s) changed:

- `docs/impl/IMPL-000001.md` (added)
- `docs/impl/IMPL-000002.md` (added)
- `docs/lld/LLD-000001.md` (added)
- `docs/qa/QA-000001.md` (added)
- `docs/security/SEC-000001.md` (added)
- `docs/tdd/TDD-000001.md` (added)
- `src/index.js` (modified)
- `test/index.test.js` (modified)

## Commits

- 269703b Add greet(name) returning hello NAME with unit tests

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
