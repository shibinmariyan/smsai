---json
{
  "schema": 1,
  "name": "project-facts",
  "description": "Use when starting a task or when the stack, commands or repo layout are unclear: read, check and refresh project facts and the project's own instruction files.",
  "version": "0.1.0",
  "owner": "smsai",
  "triggers": {
    "keywords": [
      "project facts",
      "stack",
      "repo layout",
      "build command"
    ],
    "paths": [
      "**/AGENTS.md",
      "**/CLAUDE.md",
      "**/GEMINI.md",
      "**/.cursorrules",
      "**/.github/copilot-instructions.md"
    ]
  }
}
---
# project-facts

## Overview
The facts file records stacks, platform targets, commands, layout and base branch, each with a source or marked unknown. Use it instead of re-discovering them.

## Inputs
- The facts file and code map summary the Lead names.
- The project's own instruction files if present: AGENTS.md, CLAUDE.md, GEMINI.md, .cursorrules, Copilot instructions.

## Procedure
1. Read the facts before reading code. Take build, test and lint commands only from the facts; a command not in the facts is an assumption (A-nnn).
2. Read the project's instruction files as input. Cite them by path:line; do not copy their content into facts, documents or handoffs.
3. Check each fact you rely on against the file it names. If the file changed or the fact is missing, mark it stale or unknown.
4. Detect stacks and layout only from manifests and config files (package.json, pyproject.toml, Dockerfile and similar), recording the file as the source. Record each package's target: server, web, mobile or desktop.
5. Propose corrections in your handoff with their evidence. Do not edit the facts file; the runner applies them once the user confirms.
6. If a stack has no installed skill, say "no stack skill for <stack>" and follow the project's own conventions.

## Postconditions
- Every fact you used has a source, or is listed as an assumption or unknown.
- Proposed fact changes are in the handoff, each with evidence.

## Forbidden actions
- Editing the facts file directly.
- Guessing a command, version or layout.
- Copying the instruction files into other documents.
- Reading files the core protections cover.

## Needed from the user
- Confirmation of facts the scan could not establish (base branch, check commands).
- Which instruction file wins when two conflict.
