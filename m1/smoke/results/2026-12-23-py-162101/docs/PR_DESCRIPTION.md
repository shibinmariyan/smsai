# Add greet(name) returning hello <name>

## Ticket

n/a

## Summary

Adds greet(name) to sample_app, returning the string hello followed by the name, with a unit test test_greet. Designed in LLD-000001, implemented in IMPL-000001, reviewed in SEC-000001 (pass) and cleared in QA-000001.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

smsai check -- pytest on the staged tree: 2 passed (chk-003). Lint and type check: not in the project facts, not run.

## Notes for reviewer

Assumptions accepted by the user: A-001 (no validation of name), A-002 (test command pytest).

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

- bab3fd4 Add greet(name) returning hello <name>

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
