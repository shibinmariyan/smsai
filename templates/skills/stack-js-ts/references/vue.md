---json
{
  "schema": 1,
  "skill": "stack-js-ts",
  "reference": "vue",
  "written_for": "Vue 3.x (Composition API, `<script setup>`), Pinia, Vue Router 4; reviewed each SMSAI release",
  "verified": false,
  "verified_note": "written_for not yet checked against the framework release notes; check before release (plan section 5 rule 6)"
}
---
# Vue

- Follow the project's API style; in Vue 3 projects prefer the Composition API with `<script setup>` and TypeScript if the project uses it.
- Props down, events up. Do not mutate props; use `defineProps`/`defineEmits` with types.
- Use `ref` and `reactive` deliberately; do not destructure reactive objects (use `toRefs`). Use `computed` for derived values, `watch` for side effects, and clean up in `onUnmounted`.
- Extract reusable logic into composables; keep them free of component-specific assumptions.
- Pinia for shared state; keep stores small and by domain; do not put server data in stores unless the project's pattern does.
- `v-for` always has a stable `:key`; never combine `v-if` and `v-for` on one element.
- Do not use `v-html` with untrusted content.
- Router: lazy-load route components; navigation guards help UX but are not authorization.
- Tests: Vue Test Utils or the project's library; assert rendered output and emitted events.

Common mistakes: losing reactivity by destructuring; mutating props; watchers that should be computed; large components that mix concerns.
