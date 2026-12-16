---json
{
  "schema": 1,
  "skill": "stack-js-ts",
  "reference": "nextjs",
  "written_for": "Next.js 14/15 App Router; reviewed each SMSAI release",
  "verified": false,
  "verified_note": "written_for Next.js 14/15: https://github.com/vercel/next.js/releases lists v16.5.2 as latest and v15.5.31; no 14.x release is listed"
}
---
# Next.js

- Check whether the project uses the App Router (`app/`) or the Pages Router (`pages/`) and follow it; do not mix without a design decision.
- App Router: components are server components by default. Add `'use client'` only to the smallest component that needs state, effects or browser APIs; keep client boundaries low in the tree.
- Never import server-only code or read secrets in client components. Only `NEXT_PUBLIC_` variables reach the browser.
- Fetch data in server components or route handlers; understand the caching and revalidation defaults of the version in use, and set them explicitly (`revalidate`, `no-store`, tags) rather than relying on defaults.
- Server actions and route handlers are public endpoints: authenticate, authorize and validate input in each. Do not trust hidden form fields or client-sent ids.
- Use `next/image`, `next/font` and `next/link`; set metadata with the metadata API (see web-seo).
- Provide `loading` and `error` boundaries and `not-found` handling for routes.
- Keep route handlers thin; share logic with plain modules.
- Middleware runs on every matching request and in a restricted runtime; keep it small and do not use it as the only authorization check.

Common mistakes: making a whole page a client component; fetching on the client what the server could provide; leaking data through props passed to client components; stale cached data after a mutation without revalidation.
