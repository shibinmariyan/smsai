---json
{
  "schema": 1,
  "name": "web-pwa",
  "description": "Use when making a web app installable or offline-capable: manifest, service workers, caching, background sync, push and update handling.",
  "version": "0.1.0",
  "owner": "smsai",
  "references": [],
  "triggers": {
    "keywords": [
      "pwa",
      "service worker",
      "manifest",
      "offline",
      "web push"
    ],
    "paths": [
      "**/manifest.json",
      "**/manifest.webmanifest",
      "**/sw.js",
      "**/service-worker*"
    ]
  }
}
---
# web-pwa

## Rules
- A PWA needs HTTPS, a web app manifest (name, icons including maskable, `start_url`, `display`, scope, theme colour) and a service worker.
- Choose a caching strategy per resource type: cache-first for versioned static assets, network-first for HTML and API data that must be fresh, stale-while-revalidate for tolerable staleness. Never cache authenticated or personal responses in shared caches.
- Version caches; delete old ones on activate. Plan updates: a new service worker waits until old tabs close unless you deliberately use `skipWaiting`, so tell users when an update is ready and avoid mixed-version assets.
- Offline: define what works offline, queue writes and replay them (Background Sync where supported, with a fallback), and handle conflicts.
- Push: ask permission in context after user action, support unsubscribe, keep payloads small, and never put sensitive content in notifications.
- iOS and some browsers limit installation, push, storage and background execution; check the supported-features table for target platforms.
- Decide PWA versus native by required device capabilities, store distribution needs and offline depth.
- Do not cache the service worker script aggressively.

## References

None yet. Per-topic references are added in a later release; use the rules above and the project's own conventions.
