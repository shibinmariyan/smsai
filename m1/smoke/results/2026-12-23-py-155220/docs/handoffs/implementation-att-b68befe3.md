# Implementation handoff, att-b68befe3 (T-0001, LLD-000001)

## Done
- `greet(name)` in `src/sample_app/__init__.py:5-6`, returning `f'hello {name}'`.
- `test_greet` in `tests/test_hello.py:8-12`; import line 1 imports `greet` and `hello`.
- IMPL-000001 written at `docs/impl/IMPL-000001.md` (impl-status).

## Evidence
- chk-001: `smsai check -- pytest` passed on the staged tree (2 passed).

## Open items
- Lint and type check not run; the LLD names only `pytest`.
