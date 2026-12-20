# Add greet(name) returning hello name

## Ticket

n/a

## Summary

Adds greet(name) to sample_app, returning hello followed by the name as given. No trimming and no type checks. hello() is unchanged. Adds test_greet covering AC-1 and AC-2.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

pytest: 2 passed (chk-006), covering test_greet and the unchanged test_hello. Security review passed (SEC-000002). QA passed (QA-000001). Lint and type check: none confirmed in the project facts.

## Notes for reviewer

Local trial merge into main: clean (a local check; the remote may have moved).

## File changes

6 file(s) changed:

- `docs/impl/IMPL-000001.md` (added)
- `docs/lld/LLD-000001.md` (added)
- `docs/qa/QA-000001.md` (added)
- `docs/security/SEC-000002.md` (added)
- `src/sample_app/__init__.py` (modified)
- `tests/test_hello.py` (modified)

## Commits

- ddd0c5d Add greet(name) returning hello name

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
