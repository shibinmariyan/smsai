---json
{
  "schema": 1,
  "name": "web-i18n",
  "description": "Use when adding languages or locale handling: locale selection, URLs, message formats and plurals, date and number formatting, RTL and fallbacks.",
  "version": "0.1.0",
  "owner": "smsai",
  "references": [],
  "triggers": {
    "keywords": [
      "i18n",
      "localization",
      "translation",
      "locale",
      "rtl",
      "hreflang"
    ],
    "paths": [
      "**/locales/**",
      "**/*.resx",
      "**/*.po",
      "**/strings.xml"
    ]
  }
}
---
# web-i18n

## Rules
- No user-visible text in code: use the project's message catalogue and format (resx, PO, JSON, ARB, `strings.xml`, String Catalogs). Keys are stable and meaningful; translators see context.
- Use ICU message syntax or the platform equivalent for plurals, gender and selects; never build sentences by concatenation.
- Format dates, times, numbers and currencies with the locale-aware platform APIs (such as `Intl`); store timestamps in UTC and convert for display; currency needs an explicit currency code.
- Locale selection order: explicit user choice, then saved preference, then request language, then default. Reflect the locale in the URL (path or domain) for indexable pages, with `hreflang` and canonical links.
- Define fallbacks (for example regional to base language to default) and show no raw keys to users.
- Support right-to-left: logical CSS properties, mirrored layout, bidirectional text handling.
- Leave room for text expansion; do not hard-code widths. Sort and compare strings with locale-aware collation.
- Localised data (names, addresses, phone formats) is validated per locale; do not assume a format.
- Test with a pseudo-locale to find hard-coded strings and layout breaks.

## References

None yet. Per-topic references are added in a later release; use the rules above and the project's own conventions.
