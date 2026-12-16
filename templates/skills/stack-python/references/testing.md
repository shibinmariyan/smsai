---json
{
  "schema": 1,
  "skill": "stack-python",
  "reference": "testing",
  "written_for": "pytest 9.x (Python 3.10+); reviewed each SMSAI release",
  "verified": true,
  "verified_note": "checked 2026-12-16 against https://docs.pytest.org/en/stable/changelog.html (first 100000 chars); latest release seen: 9.2.0 (2026-10-27)"
}
---
# Python testing

- Use the framework already in the project (pytest or unittest); do not add a second one. Run tests only through the confirmed check command.
- Name tests after the criterion they prove (for example `test_BR_AUTH_001_AC1_rejects_expired_token`).
- Arrange, act, assert; one behaviour per test; assert outcomes, not implementation calls.
- Use fixtures for setup and teardown; keep them small; scope them as narrowly as possible. Use `tmp_path` for files and `monkeypatch` for environment and attributes.
- Parametrise (`pytest.mark.parametrize`; `indirect`, `ids` and `scope` are keyword-only since 9.2) for boundaries and invalid inputs instead of copying tests.
- Mock only at boundaries (network, clock, filesystem, third-party services); do not mock the code under test. Prefer fakes over deep mock chains.
- No network, real clock or shared state in unit tests; freeze or inject time; seed randomness.
- Test errors: `pytest.raises(..., match=...)` with the specific exception; `match` is a regex, so escape `|` and other metacharacters. Deprecation warnings that became errors in 9.0 mean old `PytestRemovedIn9Warning` code fails.
- Async tests use the project's async plugin; do not call `asyncio.run` inside tests unless needed.
- Coverage is a signal, not a goal; do not add trivial tests to raise a number.
- A flaky test is a bug: fix or report it; do not retry-until-green or skip it.
