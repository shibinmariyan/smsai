---json
{
  "schema": 1,
  "name": "mobile-architecture",
  "description": "Use when designing mobile app structure: offline-first and sync, app state, deep links, push notifications, store constraints and forced updates.",
  "version": "0.1.0",
  "owner": "smsai",
  "references": [],
  "triggers": {
    "keywords": [
      "mobile",
      "offline-first",
      "deep link",
      "push notification",
      "app store"
    ],
    "paths": []
  }
}
---
# mobile-architecture

## Rules
- Assume unreliable networks. Decide what works offline; store data locally, queue writes, sync with conflict rules (last-write-wins, merge or user choice) stated per data type, and show sync status.
- Keep a single source of truth for state per feature; UI observes it. Save and restore state across process death.
- Deep links and universal or app links need verified domains and validation of all parameters; treat link input as untrusted. Handle links when the app is closed and when running.
- Push: request permission in context, store tokens server-side and refresh them, never send sensitive content, handle notification taps via deep links.
- Store constraints: follow review rules for permissions, privacy declarations, background execution and payments; request only permissions the feature needs, with explained prompts.
- Forced updates: expose a minimum supported version from the server; keep the API backward compatible for old app versions still in use.
- Store secrets and tokens in the OS secure storage (Keychain or Keystore), never in plain preferences or the bundle.
- Battery, memory and startup time are features; avoid work on the main thread and limit background activity.

## References

None yet. Per-topic references are added in a later release; use the rules above and the project's own conventions.
