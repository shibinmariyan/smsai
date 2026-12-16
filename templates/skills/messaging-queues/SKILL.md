---json
{
  "schema": 1,
  "name": "messaging-queues",
  "description": "Use when designing or reviewing queues, streams, pub/sub or background job workers: delivery guarantees, retries, idempotency and outbox.",
  "version": "0.1.0",
  "owner": "smsai",
  "references": [],
  "triggers": {
    "keywords": [
      "queue",
      "kafka",
      "rabbitmq",
      "pub/sub",
      "worker",
      "outbox",
      "saga"
    ],
    "paths": []
  }
}
---
# messaging-queues

## Decide
- Queue: one consumer processes each task. Pub/sub: many subscribers each get the event. Stream (log): ordered, replayable history. Choose by whether you need replay, ordering, fan-out or simple work distribution. Use what the project already runs unless the design records a reason.

## Rules
- Assume at-least-once delivery. Make consumers idempotent (dedupe by message id or natural key).
- Retries use backoff with a cap; failures after the cap go to a dead-letter queue with an alert and a way to replay.
- Order is guaranteed only within a partition or group key; say which key preserves the order you need.
- Writing to the database and publishing a message are not atomic; use the outbox pattern (write both to the database, publish from the outbox) or equivalent.
- Long workflows across services use sagas with compensating steps; each step is idempotent and has a timeout.
- Apply back-pressure: bounded queues, consumer concurrency limits, visibility timeouts longer than processing time.
- Messages carry a schema version; evolve additively. Keep payloads small; send ids and fetch data, unless the event is the record.
- Do not put secrets or unneeded personal data in messages. Log ids, not payloads.
- Monitor queue depth, age of oldest message, failure and retry counts.

## Common mistakes
Assuming exactly-once; poison messages blocking a queue; unbounded retries; processing before commit.

## References

None yet. Per-topic references are added in a later release; use the rules above and the project's own conventions.
