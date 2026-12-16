---json
{
  "schema": 1,
  "name": "api-design",
  "description": "Use when designing or changing an API: REST/OpenAPI, GraphQL, gRPC or webhooks, with versioning, pagination, idempotency and error rules.",
  "version": "0.1.0",
  "owner": "smsai",
  "references": [],
  "triggers": {
    "keywords": [
      "api",
      "openapi",
      "graphql",
      "grpc",
      "webhook"
    ],
    "paths": [
      "**/openapi*.y*ml",
      "**/*.proto",
      "**/*.graphql"
    ]
  }
}
---
# api-design

## Rules
- The contract comes first: write or update the OpenAPI, GraphQL schema or proto before the code, and keep them in the repository.
- REST: nouns for resources, correct methods and status codes, consistent naming and casing. GET is safe and idempotent; PUT and DELETE are idempotent; POST that must not repeat takes an idempotency key.
- Errors: one consistent body (a machine-readable code, a message, a request id, and field details for validation); never leak stack traces or internals.
- Pagination: cursor-based for large or changing sets, with a maximum page size; document the default sort. Filtering and sorting are explicit and allow-listed.
- Versioning: additive changes are non-breaking; removals or meaning changes need a new version (URL or header, as the project does) and a deprecation period.
- GraphQL: limit depth and complexity, authorise per field or resolver, avoid N+1 with batching. gRPC: never reuse or renumber proto fields; reserve removed ones.
- Webhooks: sign payloads, include an event id and timestamp, retry with backoff, and make receivers idempotent.
- Every endpoint states its authentication and authorization rule. Validate all input; rate-limit.

## Common mistakes
Breaking changes without a version; unbounded lists; inconsistent errors; authorization only at the gateway.

## References

None yet. Per-topic references are added in a later release; use the rules above and the project's own conventions.
