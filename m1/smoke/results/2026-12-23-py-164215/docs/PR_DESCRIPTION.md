# Add greet(name) with unit test

## Ticket

n/a

## Summary

Adds greet(name) to src/sample_app/__init__.py, returning "hello <name>" with no input validation. Adds test_greet to tests/test_hello.py.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

pytest: 2 passed on the staged tree (smsai check chk-005). No lint or type-check command is confirmed for this project.

## Notes for reviewer

Local trial merge into main: clean (a local check; the remote may have moved).

## File changes

6 file(s) changed:

- `docs/impl/IMPL-000001.md` (added)
- `docs/lld/LLD-000001.md` (added)
- `docs/qa/QA-000001.md` (added)
- `docs/security/SEC-000001.md` (added)
- `src/sample_app/__init__.py` (modified)
- `tests/test_hello.py` (modified)

## Commits

- d4fd8f0 Add greet(name) with unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
