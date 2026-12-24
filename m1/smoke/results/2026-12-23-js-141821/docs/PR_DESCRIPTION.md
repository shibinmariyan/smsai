# Add greet(name) returning hello <name>

## Ticket

T-0001

## Summary

Adds greet(name) in src/index.js, returning the string hello followed by the name, with a unit test in test/index.test.js. Design: LLD-000001. Security review SEC-000001 and QA clearance QA-000001 passed on the staged tree.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run test: 2 passed, 0 failed (QA run chk-005). npm run lint passed (chk-006). Secret scan passed (security run chk-004).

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

- 0958b23 Add greet(name) returning hello <name>

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
