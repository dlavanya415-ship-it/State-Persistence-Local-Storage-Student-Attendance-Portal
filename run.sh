#!/usr/bin/env bash
set -euo pipefail

# One-command test, build, and preview runner for Rollcall Ledger
# Usage:
#   ./run.sh              # runs tests, builds production bundle, and starts preview server
#   ./run.sh --no-preview # runs tests and build only (useful for CI smoke checks)

NO_PREVIEW=false
if [[ "${1:-}" == "--no-preview" ]]; then
  NO_PREVIEW=true
fi

PORT="${PORT:-4173}"
HOST="${HOST:-0.0.0.0}"

echo "==> Running type check (tsc --noEmit)"
npm run lint

echo "==> Running Vitest suite (persistence edge cases & 60,000-record timing budgets)"
npm test

echo "==> Building production bundle"
npm run build

if [[ "${NO_PREVIEW}" == "true" ]]; then
  echo "==> Done (--no-preview specified)"
  exit 0
fi

echo "==> Starting Vite preview server on http://${HOST}:${PORT}"
exec npm run preview -- --port "${PORT}" --host "${HOST}"
