# Add greet function

## Ticket

T-0001

## Summary

Add exported greet(name) returning hello <name> with unit coverage.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run lint (chk-004); npm run test (chk-005, 2/2 passed)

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

- 633a737 Add greet function

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
