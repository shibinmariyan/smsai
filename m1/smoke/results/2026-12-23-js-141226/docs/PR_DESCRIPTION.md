# Add greet(name) returning hello <name>

## Ticket

T-0001

## Summary

Adds greet(name) to src/index.js, returning the string hello followed by name. The existing hello is unchanged. Adds a unit test for greet in test/index.test.js. Design: LLD-000001. Implementation: IMPL-000001. Security review: SEC-000001 (pass). QA: QA-000001 (pass).

## Type of change

- [ ] Bug fix
- [x] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run lint passed (chk-006). npm run test passed, 2 of 2 (chk-007). Assumptions A-001 (no validation of name) and A-002 (no trimming or escaping) accepted by the user.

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

- dd9b41d Add greet(name) returning hello <name>

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
