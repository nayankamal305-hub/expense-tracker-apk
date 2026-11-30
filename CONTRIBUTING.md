# Contributing

Thanks for helping with this open source expense tracker.

## Quick start

```bash
npm ci --legacy-peer-deps
npm run dev      # web preview
npx tsc --noEmit # type check
npm run build
```

## Good first contributions

- Add or fix bank SMS and email formats in `src/parse.ts` (include a sample message with numbers changed).
- Bill and due-date formats in `src/bills.ts`.
- Translations, accessibility, and tests.

## Ground rules

- Never commit real bank messages, account numbers, keys or tokens. Redact samples.
- Keep it free: no paid APIs, no API keys the user must set up.
- Keep it private: no analytics, no uploading user data.
- Never create duplicate transactions; keep the existing dedupe behaviour.

## Pull requests

Describe what changed and how you tested it. Keep PRs small and focused.
