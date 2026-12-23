# Implementation handoff, att-ec90ec33 (T-0001, LLD-000001)

## Done
- `greet(name)` added after `hello()` in `src/sample_app/__init__.py:5-6`; returns `'hello ' + name`. `hello()` unchanged (`:1-2`).
- Unit test `test_greet_returns_hello_with_name` in `tests/test_greet.py:4-6`, asserting `greet('world') == 'hello world'`, with `covers: AC-1` and `covers: AC-2` above it.
- Staged by name: the two source files and `docs/impl/IMPL-000001.md`.

## Blocker
- `smsai check -- pytest` (chk-001) failed before any test ran. The project venv's `pytest` raises `ModuleNotFoundError: No module named '_pytest'`. The runner marks it as failing on the base commit too.
- Outcome is blocked. No pass is claimed. AC-1 and AC-2 have no observed passing run.
- Owner to act: the user, to repair the project venv (pytest install). I did not reinstall packages and did not run a substitute command.

## Not run
- Lint and type check: no confirmed command in the run inputs.

## Next stage needs
- After the venv is repaired, rerun `smsai check -- pytest` on this tree and hand off again with the new check-run id.
