---json
{
  "schema": 1,
  "name": "infra-containers",
  "description": "Use when editing a Dockerfile, compose file, Kubernetes manifest or Helm chart: image, runtime and cluster conventions with references per tool.",
  "version": "0.1.0",
  "owner": "smsai",
  "detected_by": [
    "Dockerfile",
    "compose files",
    "Kubernetes manifests",
    "Helm charts"
  ],
  "references": [
    "docker",
    "kubernetes",
    "helm"
  ],
  "triggers": {
    "keywords": [
      "dockerfile",
      "docker compose",
      "kubernetes",
      "helm"
    ],
    "paths": [
      "**/Dockerfile*",
      "**/docker-compose*.y*ml",
      "**/compose*.y*ml",
      "**/Chart.yaml",
      "**/k8s/**"
    ]
  }
}
---
# infra-containers

## Overview
Conventions for container images and their orchestration. Existing project files override these defaults.

## Procedure
1. Pin base images to a specific version (a digest where the project does) from a trusted source; avoid `latest`.
2. Build small, reproducible images: multi-stage builds, a `.dockerignore`, no build tools or secrets in the final image.
3. Run as a non-root user; drop capabilities; use read-only filesystems where possible.
4. Configure through environment variables and mounted secrets; never bake secrets or environment-specific values into images or manifests.
5. Define health checks (liveness and readiness) and resource requests and limits.
6. Open the reference for the tool you are changing.

## Common mistakes
- Secrets in build args or layers; running as root; unpinned tags; missing resource limits; one container doing several jobs; ignoring graceful shutdown signals.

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
| `references/docker.md` | Editing a Dockerfile or compose file |
| `references/kubernetes.md` | Editing Kubernetes manifests |
| `references/helm.md` | Editing a Helm chart or its values |
