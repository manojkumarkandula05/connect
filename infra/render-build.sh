#!/usr/bin/env bash
# Build for Render: installs only what the server and website need, then builds both.
set -euo pipefail
PNPM="npx --yes pnpm@10.15.1"
# --prod=false: NODE_ENV=production would otherwise skip the build tools (TypeScript, Vite, esbuild).
$PNPM install --frozen-lockfile --prod=false --filter @connect/server... --filter @connect/web...
$PNPM --filter @connect/web build
$PNPM --filter @connect/server build
