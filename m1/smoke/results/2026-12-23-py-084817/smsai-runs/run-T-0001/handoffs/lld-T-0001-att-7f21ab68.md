# LLD handoff, T-0001, att-7f21ab68

Done: wrote `docs/lld/LLD-000001.md` for `greet(name)`.

- `greet` goes in `src/sample_app/__init__.py` after `hello`; the test `test_greet` goes in `tests/test_hello.py`. Both files exist and were read.
- No error handling, no configuration, no new files.
- Test command is `pytest`, taken from `.smsai/facts.json`.
- Assumption A-001: the output is `'hello '` plus the name, unchanged.
- Small tier has no BRD or TDD, so the LLD front matter uses `none` for both, and the criteria are named `T-0001-C1` and `T-0001-C2`.
- Inputs listed are the two pinned lines the Lead supplied: `request:T-0001` and `plan:T-0001`.
- Next stage: implementation, Developer 1.
