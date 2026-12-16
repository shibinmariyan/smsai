---json
{
  "schema": 1,
  "skill": "infra-ci-cd",
  "reference": "jenkins",
  "written_for": "Jenkins declarative pipeline; reviewed each SMSAI release",
  "verified": false,
  "verified_note": "written_for not yet checked against the framework release notes; check before release (plan section 5 rule 6)"
}
---
# Jenkins

- Prefer declarative pipelines with `stages`; keep scripted blocks small. Put reusable logic in a shared library with a pinned version.
- Use `withCredentials` for secrets so they are masked; never print them or interpolate them into Groovy strings (use single quotes for shell steps).
- Run builds in agents or containers with defined tools; avoid running on the controller.
- Set `options { timeout(...); disableConcurrentBuilds() }`; discard old builds.
- Require an `input` approval step before deployments; keep deployment stages separate.
- Do not execute untrusted pull request code with credentials available.
- Avoid script approvals and sandbox escapes; do not call unsafe methods.
