# Implementation handoff, att-e9b37eba (T-0001, LLD-000001)

## Done
- `greet(name)` added to `src/sample_app/__init__.py:4-5`, returning `'hello ' + name`. `hello()` unchanged (`:1-2`).
- `tests/test_greet.py` added with `test_greet` asserting `greet("world") == "hello world"` (`:4-6`), import and style as in `tests/test_hello.py`.
- `docs/impl/IMPL-000001.md` written with status, decisions, verification and limitations.
- The three files are staged by name with `smsai add`. Nothing is committed.

## Evidence
- chk-001: `smsai check -- pytest` exit 1. Failed before any test ran: `ModuleNotFoundError: No module named '_pytest'` from the project venv's pytest. The runner marks it pre-existing on the base commit. This is not evidence about `greet`.
- No pass is claimed. AC-1 is not verified on record.

## Open items
- The user repairs the project test environment (the venv's pytest), then the check is rerun.
- The test command is detected, not confirmed; the Lead must confirm it. `.smsai/facts-confirmed.json` lists none.
- Whether pytest discovers `tests/test_greet.py` is unknown (LLD [UNKNOWN]); the run did not reach collection.
- A direct Python call to verify `greet` was refused by the permission system (don't-ask mode) and not retried. Refused call: `python3 -I -c "..."` importing `sample_app` from `src` to assert `greet('world') == 'hello world'`.

## For the next stage
- Owner of the repair: the user. Owner of the fix if the check still fails after repair: dev-1.
