# Add greet(name) returning hello NAME with a unit test

## Ticket

n/a

## Summary

Adds greet(name) in src/sample_app/__init__.py, returning the string hello followed by the name. Adds tests/test_greet.py with one unit test covering T-0001.AC1 and T-0001.AC2. No change to hello() or its test.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

smsai check -- pytest: 2 passed (test_greet and test_hello). Security review and QA passed on the staged tree.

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

- 9414576 Add greet(name) returning hello NAME with a unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
