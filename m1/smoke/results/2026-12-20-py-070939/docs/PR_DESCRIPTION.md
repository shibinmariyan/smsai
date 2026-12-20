# Add greet(name) returning hello plus name, with a unit test

## Ticket

n/a

## Summary

Adds greet(name) to src/sample_app/__init__.py, returning hello, a space, then the name. hello() is unchanged. Adds tests/test_greet.py asserting greet("world") == "hello world". Security review SEC-000001 passed; QA clearance QA-000001 passed.

## Type of change

- [ ] Bug fix
- [x] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

smsai check -- pytest (chk-003): 2 tests passed. Lint and type check are not in the project facts and were not run.

## Notes for reviewer

Local trial merge into main: clean (a local check; the remote may have moved).

## File changes

6 file(s) changed:

- `docs/impl/IMPL-000001.md` (added)
- `docs/lld/LLD-000001.md` (added)
- `docs/qa/QA-000001.md` (added)
- `docs/security/SEC-000001.md` (added)
- `src/sample_app/__init__.py` (modified)
- `tests/test_greet.py` (added)

## Commits

- 0265449 Add greet(name) returning hello plus name, with a unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
