# Contributing

Thank you for your interest in contributing to **agy-auto-resume**!

## Development Setup

No `npm install` is required — the project has zero runtime and dev dependencies. Just use Node.js 18.18+:

```bash
node --version
npm test
npm run doctor
```

## Guidelines

1. Keep the project **zero-dependency** (Node.js built-ins only).
2. Write unit tests under `test/*.test.mjs` using isolated temp directories (`os.tmpdir()`).
3. Never commit personal conversation IDs, local usernames, paths, or API keys.
4. Never modify `~/.gemini/config/config.json` automatically; sidecars must always remain opt-in.
5. Keep Windows batch files (`.cmd`) pure ASCII without UTF-8 BOM.
