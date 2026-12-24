# Add greet(name) returning hello name

## Ticket

n/a

## Summary

Adds greet(name) to src/sample_app/__init__.py beside hello(); it returns the string hello followed by name. Adds tests/test_greet.py with a unit test for the output. hello() and tests/test_hello.py are unchanged.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

smsai check -- pytest passed on the staged tree (2 passed, chk-004). Security review SEC-000001 passed on the same tree; QA-000001 cleared it.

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

- 716f6c7 Add greet(name) returning hello name

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
