# Add greet(name) returning hello followed by the name

## Ticket

T-0001

## Summary

Adds greet(name) to src/index.js, returning the string hello followed by the name with one space. The existing hello export is unchanged. Adds a unit test for greet in test/index.test.js.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run test: 2 pass, 0 fail (chk-004). npm run lint passed (chk-005). Security secret scan clean (chk-003).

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

- 510471c Add greet(name) returning hello followed by the name

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
