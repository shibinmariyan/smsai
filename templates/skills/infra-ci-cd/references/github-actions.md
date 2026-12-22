---json
{
  "schema": 1,
  "skill": "infra-ci-cd",
  "reference": "github-actions",
  "written_for": "GitHub Actions current; reviewed each SMSAI release",
  "verified": true,
  "verified_note": "checked 2026-12-16 against https://blog.github.com/changelog/?label=actions; latest release seen: changelog entries dated 2026-12-16 (claim has no version)"
}
---
# GitHub Actions

- Set top-level `permissions:` to read-only (`contents: read`) and raise per job only as needed.
- Pin actions to a full commit SHA (with a version comment) for third-party actions.
- Avoid `pull_request_target` and `workflow_run` with checkout of untrusted code; they run with elevated trust.
- Never use `${{ github.event.* }}` text (titles, branch names, bodies) inside `run:`; pass it through an environment variable.
- Use environments with required reviewers for deploy jobs; prefer OIDC federation to long-lived cloud keys.
- Use `concurrency` to cancel superseded runs; set `timeout-minutes`.
- Cache with `actions/cache` or the setup action's cache keyed on the lock file.
- Reusable workflows and composite actions reduce duplication; version them.
