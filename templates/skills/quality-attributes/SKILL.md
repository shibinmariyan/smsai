---json
{
  "schema": 1,
  "name": "quality-attributes",
  "description": "Use when requirements or reviews touch performance, caching, reliability, observability, accessibility (WCAG 2.2 AA), privacy or data residency.",
  "version": "0.1.0",
  "owner": "smsai",
  "references": [],
  "triggers": {
    "keywords": [
      "performance",
      "caching",
      "reliability",
      "observability",
      "accessibility",
      "wcag",
      "privacy"
    ],
    "paths": []
  }
}
---
# quality-attributes

State each attribute that applies as a measurable target, with a way to check it; if none is given, ask rather than assume.

## Rules
- Performance: set targets (latency percentiles, throughput, load time) and measure before optimising; fix the biggest cost first.
- Caching: say what is cached, for how long, and how it is invalidated; never cache per-user data in shared caches.
- Reliability: timeouts on every external call, bounded retries with backoff, idempotent operations, graceful degradation, health checks, and a stated recovery objective for data and service.
- Observability: structured logs with request ids, metrics for rate, errors and duration, traces across services; never log secrets or personal data.
- Accessibility (WCAG 2.2 AA): semantic structure, text alternatives, keyboard operability and visible focus, sufficient contrast, labelled form controls and errors, no motion or timing traps, target sizes. Automated tools find only part of the issues.
- Privacy: collect the minimum data, state purpose and retention, protect it in transit and at rest, honour deletion and access requests as the requirements say.
- Data residency: record where data may be stored and processed, including backups, logs and third-party services.
- Each attribute traces to a requirement and a test or measurement.

## References

None yet. Per-topic references are added in a later release; use the rules above and the project's own conventions.
