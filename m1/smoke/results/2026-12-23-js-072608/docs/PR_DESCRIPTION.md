# Add greet(name) returning hello name

## Ticket

T-0001

## Summary

Adds greet(name) to src/index.js, returning the string hello followed by the name as given (OQ-1 on non-string or empty input is still open). Adds a unit test in test/index.test.js asserting greet(world) returns hello world (AC-1). Design: LLD-000001. Implementation: IMPL-000001. Security review: SEC-000001 (passed, one informational note on unescaped output). QA: QA-000001 (cleared).

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run test: 2 of 2 passed (chk-004). npm run lint: passed (chk-005). Security secret scan: passed (chk-003).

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

- eff131e Add greet(name) returning hello name

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
