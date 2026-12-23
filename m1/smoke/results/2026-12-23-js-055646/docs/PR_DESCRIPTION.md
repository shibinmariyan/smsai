# Add greet(name) returning hello name

## Ticket

n/a

## Summary

Adds greet(name) to src/index.js, returning the string hello followed by the name (String conversion, no validation). Adds unit tests for greet in test/index.test.js. The existing hello export and its test are unchanged. Documents: LLD-000001, IMPL-000001, SEC-000001, QA-000001.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run test: 3 of 3 passed (chk-005). npm run lint (node --check src/index.js): passed (chk-006). Security secret scan: no findings (chk-004).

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

- 91ece8d Add greet(name) returning hello name

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
