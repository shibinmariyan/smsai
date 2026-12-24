# Add greet(name) returning hello followed by name

## Ticket

T-0001

## Summary

Adds greet(name) to src/index.js, returning the text hello followed by name, next to the existing hello export. Adds a unit test for it in test/index.test.js. Task T-0001.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run test: 2 of 2 passed on the cleared tree. npm run lint passed. Security review SEC-000001 and QA-000001 passed.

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

- 9d23fbe Add greet(name) returning hello followed by name

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
