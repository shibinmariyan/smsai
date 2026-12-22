---json
{
  "schema": 1,
  "name": "architecture-styles",
  "description": "Use when choosing or reviewing an architecture style: modular monolith, microservices, serverless, event-driven or clean/hexagonal.",
  "version": "0.1.0",
  "owner": "smsai",
  "references": [],
  "triggers": {
    "keywords": [
      "architecture style",
      "microservices",
      "modular monolith",
      "hexagonal"
    ],
    "paths": []
  }
}
---
# architecture-styles

## Decide by need, not fashion
| Style | Choose when | Not worth it when |
|---|---|---|
| Modular monolith | One team or deploy unit, clear module boundaries wanted, simple operations | Parts need independent scaling or release |
| Microservices | Several teams, independent deploy and scaling, mature delivery and observability | Small team, unclear boundaries, no platform support |
| Serverless | Spiky or low-volume workloads, event triggers, little ops capacity | Steady heavy load, long jobs, strict latency, vendor lock-in concerns |
| Event-driven | Decoupled producers and consumers, async workflows, fan-out | Strong immediate consistency is needed everywhere |
| Clean or hexagonal | Domain logic must outlive frameworks and be testable without I/O | Simple CRUD with little logic |

## Rules
- Start from requirements and quality attributes (scale, availability, team structure), and record the decision, options and trade-offs in the TDD decisions table.
- Prefer the simplest style that meets them; a modular monolith can be split later along module boundaries.
- Every extra network hop adds failure modes, latency and operational cost; name them.
- Boundaries follow business capabilities and data ownership; one owner per data set.
- Prefer the project's existing style unless the design records a reason to change.

## References

None yet. Per-topic references are added in a later release; use the rules above and the project's own conventions.
