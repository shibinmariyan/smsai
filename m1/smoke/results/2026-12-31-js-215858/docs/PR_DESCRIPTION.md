# Add greet(name) returning hello NAME with a unit test

## Ticket

n/a

## Summary

Adds an exported greet(name) to src/index.js that returns hello followed by the name, and one unit test in test/index.test.js covering T-0001 AC1 and AC2. Per LLD-000001 (A-001 accepted: no validation of non-string input).

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run lint and npm run test passed on the cleared tree (2 tests, 0 failing). Security review SEC-000001 round 2 passed. QA-000001 cleared the tree. No type check is configured.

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

- 04272b7 Add greet(name) returning hello NAME with a unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
