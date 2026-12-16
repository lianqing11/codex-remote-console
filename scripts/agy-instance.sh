#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
case "${1:-start}" in
  start)
    export NODE_ENV=production
    exec ./node_modules/.bin/tsx server/index.ts
    ;;
  build)
    exec npm run build:proxy
    ;;
  *) echo 'Usage: scripts/agy-instance.sh [start|build]' >&2; exit 2 ;;
esac
