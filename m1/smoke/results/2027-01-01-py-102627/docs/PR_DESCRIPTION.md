# Add greet(name) returning hello followed by the name

## Ticket

n/a

## Summary

Adds greet(name) to src/sample_app/__init__.py, returning hello, a space and the name, with a unit test in tests/test_greet.py. hello() and its test are unchanged.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

smsai check -- pytest: 2 of 2 passed on the staged tree (chk-004). Security review SEC-000001 passed. QA report QA-000001 cleared the tree.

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

- 22be7d0 Add greet(name) returning hello followed by the name

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
