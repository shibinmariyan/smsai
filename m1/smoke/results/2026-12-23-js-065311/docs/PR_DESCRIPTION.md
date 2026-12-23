# Add greet(name) returning hello followed by the name

## Ticket

T-0001

## Summary

Adds an exported greet(name) function in src/index.js that returns hello followed by the name, with a unit test in test/index.test.js. The existing hello export is unchanged. Documents: LLD-000001, IMPL-000001, SEC-000001, QA-000001.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run test: 2 of 2 passed (QA run chk-006). npm run lint passed (chk-007).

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

- 862bf5f Add greet(name) returning hello followed by the name

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
