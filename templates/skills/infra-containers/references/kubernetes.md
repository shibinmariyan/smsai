---json
{
  "schema": 1,
  "skill": "infra-containers",
  "reference": "kubernetes",
  "written_for": "Kubernetes 1.35 to 1.38 API versions; reviewed each SMSAI release",
  "verified": true,
  "verified_note": "checked 2026-12-16 against https://kubernetes.io/releases/ (supported 1.35-1.38; latest seen 1.38.0) and 2026-12-20 against https://kubernetes.io/docs/reference/using-api/deprecation-guide/ read to the end (page last modified 2025-05-16): batch/v1beta1 and policy/v1beta1 removed in v1.25, autoscaling/v2beta2 in v1.26, flowcontrol.apiserver.k8s.io/v1beta3 in v1.32; the page has no section after v1.32, so it lists no removal for 1.33 to 1.38. Recheck the guide each SMSAI release"
}
---
# Kubernetes

- Use current stable API versions; do not use removed APIs (for example `batch/v1beta1`, `policy/v1beta1`, `autoscaling/v2beta2`, `flowcontrol.apiserver.k8s.io/v1beta3`; use `batch/v1`, `policy/v1`, `autoscaling/v2`, `flowcontrol.apiserver.k8s.io/v1`). Set labels (`app.kubernetes.io/*`) consistently; selectors must match the pod template labels.
- Workloads: set `resources.requests` and `limits`, `readinessProbe`, `livenessProbe` (and `startupProbe` for slow starts), and a rolling update strategy; set `terminationGracePeriodSeconds` to suit shutdown.
- Security context: `runAsNonRoot`, `readOnlyRootFilesystem`, `allowPrivilegeEscalation: false`, drop all capabilities, a seccomp profile.
- Secrets and config: `ConfigMap` for non-sensitive values, `Secret` (or an external secrets operator) for sensitive ones; manifests hold names, never values. Mount rather than expose as env when practical.
- Use a dedicated `ServiceAccount` with least-privilege RBAC; disable token automounting when unused.
- Add `NetworkPolicy` where the cluster enforces it; define `PodDisruptionBudget` for replicated services.
- Do not use `latest` tags or `hostPath`/`privileged` without a recorded reason.
- Validate with a dry run or schema validation through the confirmed check command; never run `kubectl apply` against a real cluster.
