---json
{
  "schema": 1,
  "skill": "infra-iac",
  "reference": "terraform",
  "written_for": "Terraform 1.x / OpenTofu 1.x; reviewed each SMSAI release",
  "verified": true,
  "verified_note": "checked 2026-12-16 against https://github.com/hashicorp/terraform/releases and https://github.com/opentofu/opentofu/releases; latest release seen: Terraform v1.17.3, OpenTofu v1.13.11"
}
---
# Terraform

- Pin `required_version` and `required_providers`; commit the lock file.
- Remote state with locking; never edit state by hand or run `apply`, `destroy`, `import` or `state` commands from an agent session.
- Organise by module with clear inputs and outputs; use `variable` validation and `sensitive = true` for secret inputs and outputs. Use `tfvars` templates with placeholders.
- Prefer `for_each` over `count` for collections to avoid index-based churn. Rename with `moved` blocks to avoid replacement.
- Use `lifecycle` (`prevent_destroy`, `create_before_destroy`) deliberately; document each use.
- Use data sources and references instead of hard-coded ids; tag resources consistently.
- Run `fmt`, `validate` and `plan` (read-only) through confirmed check commands and summarise adds, changes and destroys in the handoff.
