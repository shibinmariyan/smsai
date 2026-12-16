---json
{
  "schema": 1,
  "skill": "infra-ci-cd",
  "reference": "gitlab-ci",
  "written_for": "GitLab CI current (docs checked 2026-12-16); reviewed each SMSAI release",
  "verified": true,
  "verified_note": "checked 2026-12-16 against https://docs.gitlab.com/ci/yaml/ (first 100000 chars) and https://docs.gitlab.com/ci/yaml/deprecated_keywords/ (\"only and except are deprecated ... use rules\"); GitLab release number not read from an official page"
}
---
# GitLab CI

- Define `stages`, and use `rules:` (`only`/`except` are deprecated and may be removed in a future major milestone) to control when jobs run; do not run deploy jobs on merge request pipelines from forks.
- Mark secrets as masked and protected variables, scoped to protected branches or environments; never echo them.
- Use `needs` for faster DAG pipelines, `cache` keyed on lock files, and `artifacts` with `expire_in`.
- Pin images and included templates to versions; use `include:project` with `ref` (a fully qualified ref such as `refs/tags/<tag>` avoids ambiguity; `include:remote` takes no `ref`).
- Use `environment` and manual or protected jobs for deployments.
- Use `interruptible: true` for jobs safe to cancel; set `timeout`.
