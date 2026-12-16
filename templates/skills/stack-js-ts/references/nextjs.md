---json
{
  "schema": 1,
  "skill": "stack-js-ts",
  "reference": "nextjs",
  "written_for": "Next.js 15/16 App Router; reviewed each SMSAI release",
  "verified": true,
  "verified_note": "checked 2026-12-16 against https://nextjs.org/support-policy (16.x active, 15.x maintenance until 2027-01-31, 14 unsupported), https://nextjs.org/docs/app/guides/upgrading/version-16, https://nextjs.org/docs/app/guides/upgrading/version-15; latest release seen: 16.5.x (per version-16 guide flag history)"
}
---
# Next.js

- Check whether the project uses the App Router (`app/`) or the Pages Router (`pages/`) and follow it; do not mix without a design decision.
- App Router: components are server components by default. Add `'use client'` only to the smallest component that needs state, effects or browser APIs; keep client boundaries low in the tree.
- Never import server-only code or read secrets in client components. Only `NEXT_PUBLIC_` variables reach the browser.
- Fetch data in server components or route handlers; since 15, `fetch` and GET route handlers are not cached by default; set caching and revalidation explicitly (`revalidate`, `force-cache`, `no-store`, tags). In 16, `revalidateTag` takes a second `cacheLife` argument (`revalidateTag(tag, 'max')`); use `updateTag` in server actions for read-your-writes.
- `cookies()`, `headers()`, `draftMode()`, `params` and `searchParams` are async (`await`); synchronous access is removed in 16.
- Server actions and route handlers are public endpoints: authenticate, authorize and validate input in each. Do not trust hidden form fields or client-sent ids.
- Use `next/image`, `next/font` and `next/link`; set metadata with the metadata API (see web-seo).
- Provide `loading` and `error` boundaries and `not-found` handling for routes.
- Keep route handlers thin; share logic with plain modules.
- Middleware (renamed `proxy` in 16, Node runtime; `middleware` stays for the edge runtime) runs on every matching request; keep it small and do not use it as the only authorization check.
- 16 uses Turbopack by default and removes `next lint`; a custom `webpack` config fails `next build` unless you pass `--webpack`.

Common mistakes: making a whole page a client component; fetching on the client what the server could provide; leaking data through props passed to client components; stale cached data after a mutation without revalidation.
