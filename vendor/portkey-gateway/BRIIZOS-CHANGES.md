# Portkey AI Gateway, vendored for briizOS

Source: https://github.com/Portkey-AI/gateway at the tag in `VERSION` (MIT, see `LICENSE`).
Copied: `src/` (without `public/` and tests), `plugins/`, `patches/`, `package.json`, `package-lock.json`, `tsconfig.json`.

briizOS additions and edits, kept to a minimum so a newer release can be dropped in:

- `entry.ts` — exports only the Hono `app`; briizOS calls `app.fetch(request)` in memory, no port.
- `conf.json` — guardrail plugins trimmed to `default`; cache off (briizOS decides caching itself).
- `src/index.ts` — the per-request console log middleware is skipped when `PORTKEY_CONSOLE_LOG=off`
  (it expects a Node HTTP server and briizOS records every call in its own Log Panel).

Build: `npm run gateway:build` → `electron/vendor/portkey-gateway.mjs` (ignored by git, rebuilt at postinstall).
To upgrade: replace the copied folders from the new tag, re-apply the one `src/index.ts` edit, update `VERSION`.
