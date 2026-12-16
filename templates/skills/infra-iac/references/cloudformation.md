---json
{
  "schema": 1,
  "skill": "infra-iac",
  "reference": "cloudformation",
  "written_for": "CloudFormation current; reviewed each SMSAI release",
  "verified": false,
  "verified_note": "not checked: AWS CloudFormation user guide fetch returned only the page title, with no version or date content"
}
---
# CloudFormation

- Use `Parameters` with constraints and `NoEcho` for sensitive inputs; never hard-code values. Prefer dynamic references to a secret store for secrets.
- Use `Outputs` and exports sparingly; exports create tight coupling between stacks.
- Give IAM policies least privilege; avoid `*` actions and resources.
- Set `DeletionPolicy` and `UpdateReplacePolicy` on stateful resources (databases, buckets) and avoid changes that force replacement.
- Prefer intrinsic functions and `!Ref` over string concatenation of identifiers; avoid unneeded explicit names that block replacement.
- Break large stacks into nested stacks or separate stacks by lifecycle.
- Validate with the template linter and a change set preview through confirmed check commands; never create, update or delete a stack.
