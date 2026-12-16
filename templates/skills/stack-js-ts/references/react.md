---json
{
  "schema": 1,
  "skill": "stack-js-ts",
  "reference": "react",
  "written_for": "React 18/19; reviewed each SMSAI release",
  "verified": false,
  "verified_note": "not checked: React 19 is current (19.3.1, https://github.com/facebook/react/releases) but React 18 support status was not confirmed from source; releases page is paginated"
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
- In React 19 follow the project's use of actions and `use`; do not adopt new APIs the project does not use.

Common mistakes: missing effect dependencies, stale closures, state updates after unmount, using effects to sync state that could be derived, giant context values that re-render everything.
