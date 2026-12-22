---json
{
  "schema": 1,
  "skill": "stack-js-ts",
  "reference": "testing",
  "written_for": "Vitest 5 (Node 22.12+, Vite 6.4+), Jest 30, node:test; reviewed each SMSAI release",
  "verified": true,
  "verified_note": "checked 2026-12-16 against https://vitest.dev/guide/migration (v5.1.2 current), https://jestjs.io/docs/upgrading-to-jest30, https://jestjs.io/docs/getting-started (30.5 current); latest release seen: Vitest 5.1.2, Jest 30.5"
}
---
# JS/TS testing

- Use the runner already in the project (Vitest, Jest or `node:test`); do not add another. Run tests only through the confirmed check command.
- Name tests after the criterion they prove; keep one behaviour per test.
- Arrange, act, assert. Assert outcomes and rendered output, not implementation details or call counts, unless the call is the behaviour.
- Mock only at boundaries (network, time, filesystem, third-party services). Use fake timers for time; restore globals between tests; Vitest 5 clears mock call history before each test by default (`clearMocks`), Jest 30 does not unless configured.
- No real network or shared state in unit tests. Isolate data per test.
- Always await async assertions (`await expect(...).rejects...`); a missing `await` makes a test pass vacuously (Vitest 5 fails unawaited async assertions). Jest 30 removed the old matcher aliases (`toBeCalled`, `toThrowError`): use `toHaveBeenCalled`, `toThrow`.
- UI tests: query by role and label (Testing Library), interact like a user, avoid querying by class or internal ids; wait for async UI with the library's utilities, not fixed sleeps.
- Test error paths and boundaries, not only the happy path.
- Snapshots only for small, stable output; review snapshot diffs rather than updating blindly.
- End-to-end tests use the project's driver, with stable selectors and per-test data.
- A flaky test is a bug: fix or report; do not retry until green or skip.
