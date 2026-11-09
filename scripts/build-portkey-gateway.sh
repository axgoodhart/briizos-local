#!/usr/bin/env bash
# Bundles vendor/portkey-gateway into one file the Electron main process imports in memory.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VENDOR="$ROOT/vendor/portkey-gateway"
OUT="$ROOT/electron/vendor/portkey-gateway.mjs"
STAMP="$ROOT/electron/vendor/portkey-gateway.build.json"
ESBUILD="$ROOT/node_modules/.bin/esbuild"

# ==== BUILD SETTINGS ====
TARGET=node22          # Electron 40 ships Node 22
FORMAT=esm             # the gateway source uses top-level await, so CommonJS is not an option

if [[ ! -x "$ESBUILD" ]]; then echo "esbuild is missing; run npm install first" >&2; exit 1; fi
if [[ ! -d "$VENDOR/node_modules" || "${FORCE:-}" == "1" ]]; then
  (cd "$VENDOR" && npm ci --ignore-scripts --no-audit --no-fund && node_modules/.bin/patch-package)
fi
mkdir -p "$(dirname "$OUT")"
"$ESBUILD" "$VENDOR/entry.ts" --bundle --platform=node --format="$FORMAT" --target="$TARGET" \
  --outfile="$OUT" --log-level=warning \
  --banner:js="import { createRequire as __briizosCreateRequire } from 'node:module'; const require = __briizosCreateRequire(import.meta.url);"
printf '{ "version": "%s", "builtAt": "%s", "bytes": %s }\n' "$(cat "$VENDOR/VERSION")" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$(stat -f %z "$OUT")" > "$STAMP"
echo "portkey gateway $(cat "$VENDOR/VERSION") → $OUT ($(du -h "$OUT" | cut -f1))"
