---json
{
  "schema": 1,
  "skill": "infra-ci-cd",
  "reference": "azure-devops",
  "written_for": "Azure Pipelines YAML schema; reviewed each SMSAI release",
  "verified": false,
  "verified_note": "written_for not yet checked against the framework release notes; check before release (plan section 5 rule 6)"
}
---
# Azure Pipelines

- Use YAML pipelines with stages, jobs and templates; keep shared logic in templates in a protected repository.
- Use variable groups and secret variables or a key vault link for secrets; secrets are not auto-exposed to scripts, map them explicitly and never echo them.
- Use environments with approvals and checks for deployments; keep build and deploy in separate stages.
- Pin task versions (`Task@2`) and container images; restrict service connection scopes and use workload identity where available.
- Use `condition` and `dependsOn` explicitly; set `timeoutInMinutes`.
- Do not run deployment steps on pull request validation builds.
