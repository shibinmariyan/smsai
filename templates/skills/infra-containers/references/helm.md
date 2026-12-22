---json
{
  "schema": 1,
  "skill": "infra-containers",
  "reference": "helm",
  "written_for": "Helm 3; reviewed each SMSAI release",
  "verified": true,
  "verified_note": "checked 2026-12-16 against https://github.com/helm/helm/releases; latest release seen: v3.22.2 (3.x line; v4.3.3 is latest overall)"
}
---
# Helm

- Keep `values.yaml` documented, with safe defaults and no secrets; per-environment values go in separate files.
- Template names with helpers (`_helpers.tpl`) and the standard labels; quote strings that could be parsed as numbers or booleans (`| quote`).
- Use `required` for mandatory values, and validate structure with `values.schema.json`.
- Avoid logic-heavy templates; avoid `lookup` in charts meant to render offline.
- Resources, probes and security context follow the kubernetes reference; expose them as values.
- Version the chart (`version`) and the app (`appVersion`) separately; bump the chart version with every change.
- Check with `helm lint` and `helm template` through the confirmed check commands; never `helm install` or `upgrade` against a real cluster.
- Hooks and CRDs need care: CRDs in `crds/` are not upgraded by Helm.
