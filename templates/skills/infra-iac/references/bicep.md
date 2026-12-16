---json
{
  "schema": 1,
  "skill": "infra-iac",
  "reference": "bicep",
  "written_for": "Bicep current stable; reviewed each SMSAI release",
  "verified": false,
  "verified_note": "written_for not yet checked against the framework release notes; check before release (plan section 5 rule 6)"
}
---
# Bicep

- Use parameters with `@allowed`, `@minLength` and `@secure()` decorators; never put secret values in parameter files.
- Use modules for reuse; keep outputs free of secrets.
- Pin resource API versions; prefer symbolic references (`parent`, resource properties) over string-built ids and `dependsOn` where implicit dependencies suffice.
- Use managed identities and role assignments with least privilege instead of keys.
- Set tags, diagnostic settings and network restrictions (private endpoints, deny-by-default) as the design states.
- Validate with `bicep build`, linter output and a `what-if` preview through confirmed check commands; never run a deployment.
