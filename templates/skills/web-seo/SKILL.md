---json
{
  "schema": 1,
  "name": "web-seo",
  "description": "Use when a web page must be found by search engines: rendering mode, metadata, canonical URLs, sitemaps, structured data, redirects and Core Web Vitals.",
  "version": "0.1.0",
  "owner": "smsai",
  "references": [],
  "triggers": {
    "keywords": [
      "seo",
      "sitemap",
      "canonical",
      "metadata",
      "structured data",
      "core web vitals"
    ],
    "paths": []
  }
}
---
# web-seo

## Rules
- Pages that must rank need their content in the HTML a crawler receives: use SSR, SSG or ISR for them; client-only rendering is for pages that need not be indexed.
- Each indexable page has a unique title and meta description, one `h1`, a self-referencing `canonical` URL, and Open Graph and social tags where sharing matters.
- `robots.txt` and `noindex` are different: robots blocks crawling; `noindex` blocks indexing and must be crawlable to work. Do not block pages you want indexed, and do not use robots as a security control.
- Publish a sitemap with canonical URLs only; keep it in sync with the routes.
- Use structured data (JSON-LD) that matches visible content; do not mark up what users cannot see.
- URLs: stable, readable, lowercase; use permanent (301 or 308) redirects when they change; avoid redirect chains and duplicate content from parameters.
- Core Web Vitals: reserve space for images and embeds, optimise and lazy-load images below the fold, limit blocking scripts, and keep interaction responsive.
- Links are real `a href` elements; SPA routes need real URLs and correct status codes (404 for missing pages).
- Multi-language sites use `hreflang` (see web-i18n).

## References

None yet. Per-topic references are added in a later release; use the rules above and the project's own conventions.
