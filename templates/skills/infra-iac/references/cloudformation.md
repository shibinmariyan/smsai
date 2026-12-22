---json
{
  "schema": 1,
  "skill": "infra-iac",
  "reference": "cloudformation",
  "written_for": "CloudFormation current (user guide checked 2026-12-16); reviewed each SMSAI release",
  "verified": true,
  "verified_note": "checked 2026-12-16 against https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/best-practices.html (CloudFormation is unversioned; no release number shown)"
}
---
# CloudFormation

- Use `Parameters` with constraints and `NoEcho` for sensitive inputs; never hard-code values. Prefer dynamic references to a secret store for secrets.
- Use `Outputs` and exports sparingly; exports create tight coupling between stacks; `Fn::GetStackOutput` reads an output without an export (weak reference, works across accounts and Regions).
- Give IAM policies least privilege; avoid `*` actions and resources.
- Set `DeletionPolicy` and `UpdateReplacePolicy` on stateful resources (databases, buckets) and avoid changes that force replacement.
- Prefer intrinsic functions and `!Ref` over string concatenation of identifiers; avoid unneeded explicit names that block replacement.
- Break large stacks into nested stacks or separate stacks by lifecycle.
- Validate with the template linter (`cfn-lint`) and a change set preview through confirmed check commands; never create, update or delete a stack.
