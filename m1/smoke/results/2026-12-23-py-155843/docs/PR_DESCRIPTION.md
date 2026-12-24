# Add greet(name) returning hello <name>

## Ticket

T-0001

## Summary

Adds greet(name) to src/sample_app/__init__.py, returning the string hello followed by the name. Adds tests/test_greet.py with one unit test for C-1. hello() is unchanged.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

pytest: 2 passed (test_greet.py and the existing test_hello.py), run on the cleared staged tree 183243b5. Security review SEC-000001 passed on the same tree.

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

- c9c1c61 Add greet(name) returning hello <name>

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
