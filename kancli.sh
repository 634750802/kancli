#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DB9_DIR="${ROOT_DIR}/.db9"
IMAGE="kancli-dev:latest"

DB9_DB_ID="${DB9_DB_ID:-}"

if [[ "${1:-}" == "--db" ]]; then
  DB9_DB_ID="${2:-}"
  shift 2
fi

# Optional separator to pass args that look like flags
if [[ "${1:-}" == "--" ]]; then
  shift 1
fi

if [[ -z "${DB9_DB_ID}" ]]; then
  echo "DB9_DB_ID is required. Set env DB9_DB_ID or pass --db <id>." >&2
  exit 1
fi

if ! sudo docker image inspect "$IMAGE" >/dev/null 2>&1; then
  (cd "$ROOT_DIR" && sudo docker build -t "$IMAGE" .)
fi

sudo docker run --rm \
  -v "$DB9_DIR:/root/.db9" \
  -v "$ROOT_DIR:/app" -w /app \
  -e DB9_DB_ID="$DB9_DB_ID" \
  "$IMAGE" bash -lc "npm ci >/dev/null 2>&1 || npm install >/dev/null; npm run build >/dev/null; node dist/index.js $*"
