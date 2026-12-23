# Implementation handoff, T-0001

Done: `greet(name)` added after `hello` in `src/sample_app/__init__.py`; `test_greet` added in `tests/test_hello.py`. `hello` and `test_hello` are unchanged. IMPL-000001 written.

Blocked on verification: `smsai check -- pytest` (chk-001) failed with `ModuleNotFoundError: No module named '_pytest'`. pytest is missing from the project venv, and the failure also happens on the base commit. No lint or type-check is confirmed in the facts. The test has not been observed passing.

Needed: the user installs pytest in the project environment, then the stage is run again for the check.
