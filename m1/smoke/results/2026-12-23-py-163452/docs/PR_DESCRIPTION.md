# Add greet(name) function with unit test

## Ticket

n/a

## Summary

Adds greet(name) to sample_app, returning "hello <name>" with no input validation, and a test_greet unit test. Design: LLD-000001. Security review SEC-000001 passed with no findings. QA-000001 passed.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

pytest via smsai check: 2 tests passed on the staged tree. No lint or type-check command is configured for this project.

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

- f8693fe Add greet(name) function with unit test

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
