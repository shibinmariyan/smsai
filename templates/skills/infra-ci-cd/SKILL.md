---json
{
  "schema": 1,
  "name": "infra-ci-cd",
  "description": "Use when editing CI/CD pipelines (GitHub Actions, Azure Pipelines, GitLab CI, Jenkinsfile): safe pipeline conventions with references per system.",
  "version": "0.1.0",
  "owner": "smsai",
  "detected_by": [
    ".github/workflows",
    "azure-pipelines.yml",
    ".gitlab-ci.yml",
    "Jenkinsfile"
  ],
  "references": [
    "github-actions",
    "azure-devops",
    "gitlab-ci",
    "jenkins"
  ],
  "triggers": {
    "keywords": [
      "pipeline",
      "workflow",
      "ci",
      "cd",
      "github actions"
    ],
    "paths": [
      "**/.github/workflows/**",
      "**/azure-pipelines.yml",
      "**/.gitlab-ci.yml",
      "**/Jenkinsfile"
    ]
  }
}
---
# infra-ci-cd

## Overview
Conventions for build and delivery pipelines. A pipeline change affects every contributor; treat it as security-sensitive.

## Procedure
1. Run the same lint, build and test commands the project facts list; do not invent steps.
2. Grant each job the minimum permissions and token scope; no write or deploy permissions on untrusted triggers (pull requests from forks).
3. Pin third-party actions, tasks, images and plugins to a version or immutable reference.
4. Take secrets from the platform's secret store; never echo them, write them into logs or artifacts, or pass them to untrusted code.
5. Do not interpolate untrusted input (branch names, titles, commit messages) directly into shell commands.
6. Cache dependencies by lock-file hash; keep builds reproducible.
7. Deployment stages need an explicit approval gate and are separate from build and test.
8. Open the reference for your system.

## Common mistakes
- Broad default token permissions; unpinned actions; secrets in logs; deploy on every push; tests that pass with `continue-on-error`.

## Postconditions
- The change validates through the confirmed check commands (lint, validate, plan or dry run where the tool has one).
- The handoff lists every changed file and the expected effect.

## Forbidden actions
- Applying, deploying or publishing anything; running destructive or state-changing commands against real environments.
- Putting secret values or real account identifiers in files.
- Weakening a security control to make a pipeline or deployment pass.

## Needed from the user
- Approval for any apply, deploy or publish step, which the user runs.

## References

| File | Open when |
|---|---|
| `references/github-actions.md` | Editing GitHub Actions workflows |
| `references/azure-devops.md` | Editing Azure Pipelines YAML |
| `references/gitlab-ci.md` | Editing GitLab CI configuration |
| `references/jenkins.md` | Editing a Jenkinsfile or shared library |
