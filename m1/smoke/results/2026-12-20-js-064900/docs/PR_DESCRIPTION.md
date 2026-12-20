# Add greet(name) that returns hello <name>

## Ticket

n/a

## Summary

Adds greet(name) to src/index.js. It returns the string hello followed by the name, used as given, with no default and no validation. The existing hello export is unchanged. Adds two unit tests in test/index.test.js covering the return value and the name handling. Traced to LLD-000001 and IMPL-000001.

## Type of change

- [ ] Bug fix
- [x] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

npm run test: 3 tests, 0 failures (chk-004). npm run lint: passed (chk-005). Secret scan on the staged tree: no findings (chk-003, security review).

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

- e3a699f Add greet(name) that returns hello <name>

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
