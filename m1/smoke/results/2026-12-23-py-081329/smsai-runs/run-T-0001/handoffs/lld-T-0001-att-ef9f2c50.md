# Handoff: lld, att-ef9f2c50 (T-0001)

## Done
- Wrote `docs/lld/LLD-000001.md` (id from `smsai next-id LLD`).
- It covers the request's three points: `greet(name)` returning `'hello ' + name`, `hello()` unchanged, and a unit test in `tests/test_hello.py`.

## Evidence (observed)
- `src/sample_app/__init__.py:1-2` holds `hello()` returning `'hello'`.
- `tests/test_hello.py:1-5` holds the import and `test_hello`.
- `pyproject.toml:6-8` sets `testpaths = ["tests"]` and `pythonpath = ["src"]`.
- No `smsai check` run was made by the Architect; no pass is claimed.

## Assumptions
- A-001: a small change needs no TDD or BRD; the request is the only source. The user confirms at plan approval.
- A-002: the test command is `pytest` from the project folder. Developers take the confirmed command from the project facts.

## Open items
- None blocking. Risk R-1 (a non-string name raises TypeError) is accepted in the LLD.

## For the next stage (implementation, dev-1)
- Implement exactly the LLD signature and the planned test `test_greet`. Do not change `hello()`.
