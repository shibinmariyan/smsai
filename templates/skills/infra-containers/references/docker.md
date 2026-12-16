---json
{
  "schema": 1,
  "skill": "infra-containers",
  "reference": "docker",
  "written_for": "Docker Engine / Compose v2 file format; reviewed each SMSAI release",
  "verified": false,
  "verified_note": "written_for says Compose v2, but https://github.com/docker/compose/releases shows latest v5.8.1 and no v2.x on the first page of results; current major is v5"
}
---
# Docker and Compose

- Order Dockerfile instructions from least to most frequently changed to use the layer cache; copy dependency manifests before source.
- Use multi-stage builds; copy only artifacts into the runtime stage. Use `COPY` not `ADD` unless extracting.
- Combine package installs with cleanup in one `RUN`; do not leave caches. Pin package versions where reproducibility matters.
- `USER` non-root; `EXPOSE` documents the port; use `ENTRYPOINT` for the program and `CMD` for default arguments; use exec form so signals reach the process.
- `.dockerignore` excludes `.git`, env files, local build output and dependencies.
- Compose: use named volumes for data, explicit networks, `depends_on` with health conditions, and `env_file` or `environment` with placeholders only. Do not publish database ports to the host without need.
- Never put real credentials in `docker-compose.yml`; reference variables.
- Compose files for development are not production configuration.
