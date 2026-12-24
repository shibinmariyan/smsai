# Add greet(name) returning hello followed by the name

## Ticket

T-0001

## Summary

Adds greet(name) to src/sample_app/__init__.py. It returns hello followed by the name, and raises TypeError for a non-string name. Its unit tests are in tests/test_greet.py. hello() and tests/test_hello.py are unchanged. Design: docs/lld/LLD-000001.md. Implementation: docs/impl/IMPL-000001.md. Security: docs/security/SEC-000001.md. QA: docs/qa/QA-000001.md.

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

smsai check -- pytest: 3 passed (tests/test_greet.py 2, tests/test_hello.py 1), run on the staged tree by QA. Security secret scan passed. Lint and type check are not in the project facts and were not run.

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

- 86f6d01 Add greet(name) returning hello followed by the name

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
