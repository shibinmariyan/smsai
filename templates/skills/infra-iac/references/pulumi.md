---json
{
  "schema": 1,
  "skill": "infra-iac",
  "reference": "pulumi",
  "written_for": "Pulumi 3.x; reviewed each SMSAI release",
  "verified": false,
  "verified_note": "written_for not yet checked against the framework release notes; check before release (plan section 5 rule 6)"
}
---
# Pulumi

- Programs are ordinary code: keep them deterministic and free of side effects outside resource declarations; do not read the cloud directly in program logic.
- Use stack configuration for environment values; mark secrets with `--secret` or `pulumi.secret`; never commit plaintext secrets or state.
- Use `ComponentResource` to group related resources; give resources stable logical names (renaming forces replacement; use `aliases`).
- Handle `Output` values with `apply` or `pulumi.interpolate`; do not use them as plain strings.
- Pin provider and SDK versions; apply least privilege to every identity created.
- Use preview (read-only) through the confirmed check command; never run `up`, `destroy`, `refresh` or stack changes.
