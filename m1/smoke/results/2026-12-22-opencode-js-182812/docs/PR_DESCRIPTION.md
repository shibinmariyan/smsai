# Add greet(name) function with unit test

## Ticket

n/a

## Summary

Adds a named ESM export greet(name) to src/index.js returning 'hello <name>' alongside the existing hello export, plus a unit test in test/index.test.js asserting greet('world') === 'hello world'.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run lint (node --check src/index.js) and npm run test (node --test test/, 2/2 pass); secret scan clean.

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

- 6d9b1df Add greet(name) function with unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
