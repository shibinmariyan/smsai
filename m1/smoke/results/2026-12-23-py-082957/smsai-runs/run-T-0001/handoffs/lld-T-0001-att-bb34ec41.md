# LLD handoff, T-0001 (att-bb34ec41)

Wrote `docs/lld/LLD-000001.md`: one task (T-0001 implementation, Developer 1).

- `greet(name)` goes in `src/sample_app/__init__.py` and returns `'hello ' + name`, with no validation.
- `test_greet` goes in `tests/test_hello.py`.
- Existing code was read at `src/sample_app/__init__.py:1-2` and `tests/test_hello.py:4-5` (observed).
- There is no BRD or TDD at the small tier, so the LLD derives AC-1 and AC-2 from the request. Front matter marks tdd and brd as none.
- No check runs were made, because this stage changes no code.
- Open items: none.
