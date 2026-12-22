---json
{
  "schema": 1,
  "skill": "stack-js-ts",
  "reference": "react",
  "written_for": "React 19; reviewed each SMSAI release",
  "verified": true,
  "verified_note": "checked 2026-12-16 against https://react.dev/versions (React 19 current, 18 only as archived docs 18.react.dev; support status of 18 not stated, so not covered); latest release seen: 19.3.0"
}
---
# React

- Components are pure functions of props and state; no side effects during render. Side effects go in event handlers or `useEffect` with a complete dependency list and a cleanup.
- Do not store derived data in state; compute it during render (use `useMemo` only after measuring).
- Never mutate state or props; create new objects and arrays.
- Lift state only as far as needed; use context for truly shared, rarely changing values; use the project's state library for the rest.
- Keys in lists must be stable and unique; never the array index when the list can reorder.
- Fetch data with the project's data layer (query library or framework loaders) and handle loading, error and empty states.
- Forms: controlled or library-managed; validate on the server as well; disable duplicate submits.
- Accessibility: semantic elements, labels for inputs, keyboard support, focus management for dialogs, alt text, sufficient contrast.
- Avoid `dangerouslySetInnerHTML`; if unavoidable, sanitise.
- Split large components; extract custom hooks for reusable logic. Use error boundaries around risky subtrees.
- Follow the project's use of actions and `use`; do not adopt new APIs the project does not use. A project still on React 18 is outside this reference: check the project's own docs.

Common mistakes: missing effect dependencies, stale closures, state updates after unmount, using effects to sync state that could be derived, giant context values that re-render everything.
