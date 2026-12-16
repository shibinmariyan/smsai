---json
{
  "schema": 1,
  "skill": "stack-js-ts",
  "reference": "electron",
  "written_for": "Electron current stable with context isolation and sandboxing; reviewed each SMSAI release",
  "verified": false,
  "verified_note": "written_for not yet checked against the framework release notes; check before release (plan section 5 rule 6)"
}
---
# Electron

Open together with the desktop-architecture skill for packaging, signing and updates.

- Treat the renderer like a web page. Keep `contextIsolation: true`, `nodeIntegration: false` and `sandbox: true`; do not loosen them for convenience.
- Expose only narrow, named functions to the renderer through the preload script with `contextBridge`; never expose `ipcRenderer`, `require` or generic channels.
- In the main process, validate every IPC message: check the sender frame and origin, validate argument shapes, and authorise the action. Never pass renderer strings to shell, file or `shell.openExternal` without validation (allow only expected URL schemes).
- Load only local content or trusted origins; set a strict Content Security Policy; deny unexpected navigation and new windows (`setWindowOpenHandler`, `will-navigate`).
- Keep secrets out of the renderer; store credentials with the OS keychain facility.
- Do not enable `webviewTag` or remote modules unless the design requires it.
- Heavy or blocking work goes to utility processes or workers, not the main process.
- Handle window lifecycle and multiple windows explicitly; quit behaviour differs by OS.
- Tests: unit test main and preload logic without launching Electron; end-to-end with the project's driver.

Common mistakes: exposing the whole Node API through the bridge; trusting `event.sender` implicitly; loading remote content in a privileged window.
