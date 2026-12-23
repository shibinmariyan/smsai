# Add greet(name) returning hello <name>

## Ticket

T-0001

## Summary

Adds the exported greet(name) function to src/index.js, returning the string hello followed by the name. Adds one unit test for it in test/index.test.js. The existing hello export is unchanged.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run test: 2 of 2 tests passed (QA check run). npm run lint: passed. Security secret scan SEC-000001: passed, no findings. QA-000001: pass.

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

- 33a4e91 Add greet(name) returning hello <name>

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
