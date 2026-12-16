---json
{
  "schema": 1,
  "skill": "stack-js-ts",
  "reference": "tauri",
  "written_for": "Tauri 2.x; reviewed each SMSAI release",
  "verified": true,
  "verified_note": "checked 2026-12-16 against https://v2.tauri.app/release/ and https://github.com/tauri-apps/tauri/releases; latest release seen: 2.13.1 (3.0.0 alphas also published)"
}
---
# Tauri

Open together with the desktop-architecture skill for packaging, signing and updates.

- The webview is untrusted. Expose Rust functionality only as `#[tauri::command]` functions, and grant each window exactly the permissions it needs through capabilities; do not use broad or wildcard permissions.
- Validate command arguments in Rust; return typed errors (implement `Serialize` for the error type) instead of panicking.
- Scope filesystem, shell and HTTP access to specific paths, programs and hosts in the capability and plugin configuration. Do not allow arbitrary shell execution.
- Set a strict Content Security Policy in `tauri.conf.json`; load no remote scripts.
- Keep long-running work async (`async` commands, spawned tasks); do not block the main thread.
- Share state with `manage` and `State`; guard with `Mutex` or similar, and avoid holding locks across `.await`.
- Keep secrets in the OS keychain or a vetted plugin, not in frontend storage.
- Frontend calls through `invoke` with typed wrappers; keep frontend framework conventions from the matching reference.
- Run `cargo clippy` and `cargo test` if the project uses them, through confirmed commands.

Common mistakes: broad capabilities copied from examples; unwrap/expect in commands; unscoped file access; mixing frontend and backend validation responsibilities.
