---json
{
  "schema": 1,
  "name": "repo-strategy",
  "description": "Use when deciding or working with repository layout: monorepo or multi-repo, workspaces, package boundaries, affected-only builds, versioning and cross-repo contracts.",
  "version": "0.1.0",
  "owner": "smsai",
  "references": [],
  "triggers": {
    "keywords": [
      "monorepo",
      "workspace",
      "multi-repo",
      "package boundaries"
    ],
    "paths": [
      "**/pnpm-workspace.yaml",
      "**/nx.json",
      "**/turbo.json",
      "**/lerna.json"
    ]
  }
}
---
# repo-strategy

## Decide
- Monorepo fits when projects change together, share code often, and one team or tooling set owns them. Multi-repo fits when lifecycles, owners, access rules or release cadence differ.
- Either needs ownership rules and a dependency direction. Do not split or merge repositories as a side effect of a feature.

## Rules
- Follow the workspace tool the project uses (Nx, Turborepo, pnpm/npm/Yarn workspaces, Gradle, Maven, .NET solutions, Melos, uv/Poetry); do not add a second one.
- Each package declares its own dependencies and public entry point; other packages import only that entry point.
- Dependencies point one way (apps to libraries to core); forbid cycles.
- Build and test only what a change affects, using the tool's affected-graph support; keep the full run in CI.
- Version shared packages explicitly (independent or fixed versioning, as the project does) and record breaking changes.
- Contracts across repositories (APIs, events, schemas) are versioned artifacts with compatibility rules, not copied code.
- Keep root configuration (lint, formatting, TypeScript or build base) shared and per-package overrides minimal.

## Common mistakes
Hidden coupling through deep imports; one giant shared utilities package; unpinned cross-repo contracts; CI that rebuilds everything.

## References

None yet. Per-topic references are added in a later release; use the rules above and the project's own conventions.
