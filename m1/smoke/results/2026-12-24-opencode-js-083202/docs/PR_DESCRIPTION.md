# Add greet(name) returning hello name with unit test

## Ticket

n/a

## Summary

Adds an exported greet(name) helper in src/index.js returning hello followed by the name, plus a unit test in test/index.test.js alongside the existing hello test.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run lint and npm run test pass; 2 tests, 2 pass, 0 fail. Security review and QA clearance recorded.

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

- fde9171 Add greet(name) returning hello name with unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
