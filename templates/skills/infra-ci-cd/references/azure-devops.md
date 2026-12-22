---json
{
  "schema": 1,
  "skill": "infra-ci-cd",
  "reference": "azure-devops",
  "written_for": "Azure Pipelines YAML schema; reviewed each SMSAI release",
  "verified": true,
  "verified_note": "checked 2026-12-16 against https://learn.microsoft.com/en-us/azure/devops/pipelines/yaml-schema/?view=azure-pipelines (page updated 2026-09-23); latest release seen: n/a (claim has no version)"
}
---
# Azure Pipelines

- Use YAML pipelines with stages, jobs and templates; keep shared logic in templates in a protected repository.
- Use variable groups and secret variables or a key vault link for secrets; secrets are not auto-exposed to scripts, map them explicitly and never echo them.
- Use environments with approvals and checks for deployments; keep build and deploy in separate stages.
- Pin task versions (`Task@2`) and container images; restrict service connection scopes and use workload identity where available.
- Use `condition` and `dependsOn` explicitly; set `timeoutInMinutes`.
- Do not run deployment steps on pull request validation builds.
