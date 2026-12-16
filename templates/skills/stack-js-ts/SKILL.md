---json
{
  "schema": 1,
  "name": "stack-js-ts",
  "description": "Use when working in a JavaScript or TypeScript project (package.json, tsconfig.json, *.ts, *.tsx): conventions and references for Node, NestJS, Next.js, React, Angular, Vue, Electron, Tauri and testing.",
  "version": "0.1.0",
  "owner": "smsai",
  "detected_by": [
    "package.json",
    "tsconfig.json"
  ],
  "references": [
    "node-express",
    "nestjs",
    "nextjs",
    "react",
    "angular",
    "vue",
    "electron",
    "tauri",
    "testing"
  ],
  "triggers": {
    "keywords": [
      "typescript",
      "javascript",
      "node",
      "npm",
      "package.json"
    ],
    "paths": [
      "**/package.json",
      "**/tsconfig.json",
      "**/*.ts",
      "**/*.tsx"
    ]
  }
}
---
# stack-js-ts

## Overview
Conventions for JavaScript and TypeScript projects. The project's own config and existing code override anything here; read them first. Open only the reference for the framework and target you touch.

## Inputs
- Facts: Node version, package manager (npm, pnpm, Yarn), framework, targets, test and lint commands.

## Procedure
1. Use the package manager and lock file in the facts; do not mix managers. Add a dependency only if the approved design names it.
2. Respect `tsconfig` strictness. Do not loosen it. Prefer `unknown` to `any`; narrow types instead of casting; avoid `@ts-ignore` (use `@ts-expect-error` with a reason only when unavoidable).
3. Validate data at runtime where it enters the program (HTTP, files, environment, storage); static types do not check it.
4. Keep modules small and side-effect free at import; use ESM or CommonJS as the project does.
5. Handle promises: `await` or return every promise; handle rejections; avoid unawaited calls in loops; limit concurrency for bulk work.
6. Never put secrets in client bundles; only variables the framework marks public may reach the browser.
7. Do not interpolate user input into HTML, `eval`, `new Function`, shell commands or SQL.
8. Run lint, type check and tests through confirmed check commands. Open the reference for your framework, and `testing.md` for test work.

## Common mistakes
- `==` comparisons, truthiness bugs with `0` and `''`, floating-point money.
- Mutating state in place where the framework expects immutable updates.
- Missing dependency lists in effects and memo hooks; stale closures.
- Trusting `JSON.parse` output as typed.
- Floating promises and unhandled rejections; blocking the event loop with sync work.
- Importing server-only code into client code.
- Adding a package for a one-line helper.

## Postconditions
- Lint, type check and tests pass through confirmed check commands.
- No new dependency outside the approved design.

## Forbidden actions
- Changing the package manager, Node version, or TypeScript strictness without approval.
- Disabling a lint rule, type check or test to pass.

## Needed from the user
- Approval for a new dependency or a framework version change.

## References

| File | Open when |
|---|---|
| `references/node-express.md` | Building or changing a Node HTTP server with Express |
| `references/nestjs.md` | Building or changing NestJS modules, controllers, providers, guards or pipes |
| `references/nextjs.md` | Building or changing Next.js routes, server components, data fetching, or server actions |
| `references/react.md` | Building or changing React components, hooks, state or forms |
| `references/angular.md` | Building or changing Angular components, services, routing, forms or signals |
| `references/vue.md` | Building or changing Vue 3 components, composables, Pinia stores or routing |
| `references/electron.md` | Building or changing Electron main, preload or renderer code, or IPC |
| `references/tauri.md` | Building or changing Tauri commands, capabilities, windows or the Rust side |
| `references/testing.md` | Writing or running JavaScript or TypeScript tests with Vitest, Jest or the Node test runner |
