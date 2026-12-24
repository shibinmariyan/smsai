# Add greet(name) returning hello <name>

## Ticket

n/a

## Summary

Adds greet(name) in src/index.js, returning the string hello followed by the name, with two unit tests in test/index.test.js. Behaviour per LLD-000001: an empty name returns hello with one trailing space; no type check (assumption A-001, accepted by the user).

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run test: 3 of 3 passed (chk-004, rerun chk-006). npm run lint passed (chk-005). Secret scan clean (chk-003). Security review SEC-000001 passed; QA-000001 cleared the staged tree.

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

- 3e0bc5a Add greet(name) returning hello <name>

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
