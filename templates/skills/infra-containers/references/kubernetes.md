---json
{
  "schema": 1,
  "skill": "infra-containers",
  "reference": "kubernetes",
  "written_for": "Kubernetes 1.28+ API versions; reviewed each SMSAI release",
  "verified": false,
  "verified_note": "written_for includes 1.28, which is end-of-life since 2024-10-22 per https://kubernetes.io/releases/; supported minors are 1.35 to 1.38"
}
---
# Kubernetes

- Use current stable API versions; do not use removed APIs. Set labels (`app.kubernetes.io/*`) consistently; selectors must match the pod template labels.
- Workloads: set `resources.requests` and `limits`, `readinessProbe`, `livenessProbe` (and `startupProbe` for slow starts), and a rolling update strategy; set `terminationGracePeriodSeconds` to suit shutdown.
- Security context: `runAsNonRoot`, `readOnlyRootFilesystem`, `allowPrivilegeEscalation: false`, drop all capabilities, a seccomp profile.
- Secrets and config: `ConfigMap` for non-sensitive values, `Secret` (or an external secrets operator) for sensitive ones; manifests hold names, never values. Mount rather than expose as env when practical.
- Use a dedicated `ServiceAccount` with least-privilege RBAC; disable token automounting when unused.
- Add `NetworkPolicy` where the cluster enforces it; define `PodDisruptionBudget` for replicated services.
- Do not use `latest` tags or `hostPath`/`privileged` without a recorded reason.
- Validate with a dry run or schema validation through the confirmed check command; never run `kubectl apply` against a real cluster.
