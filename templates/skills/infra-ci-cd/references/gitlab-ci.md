---json
{
  "schema": 1,
  "skill": "infra-ci-cd",
  "reference": "gitlab-ci",
  "written_for": "GitLab CI current; reviewed each SMSAI release",
  "verified": false,
  "verified_note": "not checked: docs.gitlab.com/releases lists GitLab 19 with no release date; body claim that only/except is not deprecated was not checked against GitLab CI docs"
}
---
# GitLab CI

- Define `stages`, and use `rules:` (not deprecated `only/except`) to control when jobs run; do not run deploy jobs on merge request pipelines from forks.
- Mark secrets as masked and protected variables, scoped to protected branches or environments; never echo them.
- Use `needs` for faster DAG pipelines, `cache` keyed on lock files, and `artifacts` with `expire_in`.
- Pin images and included templates to versions; use `include` with `ref`.
- Use `environment` and manual or protected jobs for deployments.
- Use `interruptible: true` for jobs safe to cancel; set `timeout`.
