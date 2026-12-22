---json
{
  "schema": 1,
  "name": "desktop-architecture",
  "description": "Use when designing or reviewing a desktop app: process model and IPC security, packaging, signing, auto-update, OS integration and per-OS differences.",
  "version": "0.1.0",
  "owner": "smsai",
  "references": [],
  "triggers": {
    "keywords": [
      "desktop",
      "electron",
      "tauri",
      "installer",
      "code signing",
      "auto-update"
    ],
    "paths": [
      "**/electron-builder*",
      "**/tauri.conf.json",
      "**/forge.config.*"
    ]
  }
}
---
# desktop-architecture

## Rules
- Separate privileged and unprivileged code. The UI layer is untrusted; privileged operations are narrow, validated entry points (Electron: context isolation, sandboxing, a minimal preload bridge; Tauri: scoped capabilities). See the framework's stack reference.
- Packaging: use the platform's native formats (MSIX or MSI on Windows, DMG or pkg on macOS, AppImage, deb, rpm, Flatpak or Snap on Linux) as the project targets.
- Code signing is required for trust: Windows signing certificate, macOS Developer ID signing plus notarization. Keep signing keys out of the repository; signing runs in a controlled pipeline, not on developer machines.
- Auto-update: serve updates over HTTPS, verify signatures, support rollback, and stage rollouts. An update channel is a high-value attack target.
- OS integration (menus, tray, file associations, protocol handlers, notifications, multiple windows) follows each OS's conventions; protocol and file handlers receive untrusted input.
- Local data: store in the user's app-data location, protect sensitive data with the OS keychain, and define what works offline.
- Differences matter: paths, permissions, installers, window and quit behaviour, and update mechanisms vary between Windows, macOS and Linux; test on each target.

## References

None yet. Per-topic references are added in a later release; use the rules above and the project's own conventions.
