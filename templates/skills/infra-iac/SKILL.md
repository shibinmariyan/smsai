---json
{
  "schema": 1,
  "name": "infra-iac",
  "description": "Use when editing infrastructure as code (*.tf, Bicep, CloudFormation, Pulumi): state safety, least privilege and review conventions with references per tool.",
  "version": "0.1.0",
  "owner": "smsai",
  "detected_by": [
    "*.tf",
    "Bicep",
    "CloudFormation",
    "Pulumi"
  ],
  "references": [
    "terraform",
    "bicep",
    "cloudformation",
    "pulumi"
  ],
  "triggers": {
    "keywords": [
      "terraform",
      "bicep",
      "cloudformation",
      "pulumi",
      "infrastructure as code"
    ],
    "paths": [
      "**/*.tf",
      "**/*.bicep",
      "**/cloudformation*.y*ml",
      "**/Pulumi.y*ml"
    ]
  }
}
---
# infra-iac

## Overview
Conventions for infrastructure defined as code. The deployed environment is never changed from an agent session.

## Procedure
1. Make the smallest change that meets the design; change one concern per change set.
2. Parameterise environment-specific values; no secret or account-identifying value in code. Reference secrets by name from a secret store.
3. Apply least privilege to every role, policy and network rule; no wildcard actions or open ingress without a recorded reason.
4. Enable encryption at rest and in transit, logging and backups where the resource supports them.
5. Pin provider, module and API versions.
6. Read-only checks only: format, validate, lint and plan or preview through confirmed check commands. Never apply, deploy, import, or change state.
7. State the expected plan in the handoff, including any resource replacement or deletion.
8. Open the reference for the tool you are changing.

## Common mistakes
- Hard-coded identifiers; broad IAM; public storage or databases; resources that replace when renamed; unreviewed deletions; drift from manual changes.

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
| `references/terraform.md` | Editing Terraform or OpenTofu |
| `references/bicep.md` | Editing Azure Bicep |
| `references/cloudformation.md` | Editing CloudFormation templates |
| `references/pulumi.md` | Editing Pulumi programs |
