# Add greet(name) returning 'hello <name>'

## Ticket

T-0001

## Summary

Adds a named export greet(name) in src/index.js that returns 'hello ' + name, with a unit test in test/index.test.js (AC-1, AC-2). No validation, per assumption A-001.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run test: 2 of 2 pass. npm run lint: pass. Security review SEC-000001 passed; QA QA-000001 cleared the same tree.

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

- 99c703b Add greet(name) returning 'hello <name>'

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
