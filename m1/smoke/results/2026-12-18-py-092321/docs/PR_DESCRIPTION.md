# Add greet(name) returning hello followed by the name, with unit tests

## Ticket

n/a

## Summary

Adds greet(name) to src/sample_app/__init__.py. It returns hello followed by str(name). Non-string input is converted, not rejected, and empty input is not validated, as approved in the plan. Adds tests/test_greet.py with two unit tests. hello() and tests/test_hello.py are unchanged. Design: LLD-000001. Implementation: IMPL-000001. Security review: SEC-000002 (pass). QA: QA-000001 (pass).

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor
- [ ] Documentation
- [ ] Other

## How to test

pytest: 3 of 3 passed (smsai check run chk-003, QA's own run; developer run chk-001). Test command pytest is detected from pyproject.toml, not confirmed in project facts. Lint and type-check are not configured and were not run.

## Notes for reviewer

Local trial merge into main: clean (a local check; the remote may have moved).

## File changes

6 file(s) changed:

- `docs/impl/IMPL-000001.md` (added)
- `docs/lld/LLD-000001.md` (added)
- `docs/qa/QA-000001.md` (added)
- `docs/security/SEC-000002.md` (added)
- `src/sample_app/__init__.py` (modified)
- `tests/test_greet.py` (added)

## Commits

- 71a90e3 Add greet(name) returning hello followed by the name, with unit tests

## Checklist

- [ ] Tests added or updated
- [x] No debug code left
- [x] No secrets added
- [ ] Tested locally
