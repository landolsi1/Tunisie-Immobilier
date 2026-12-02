#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
DB_PATH=:memory: node ../server/index.mjs &
server_pid=$!
trap 'kill "$server_pid" 2>/dev/null || true' EXIT

curl --fail --retry 10 --retry-connrefused --retry-delay 1 \
  http://127.0.0.1:3000/v1/communes > /dev/null
gradle :app:connectedDebugAndroidTest --no-daemon
