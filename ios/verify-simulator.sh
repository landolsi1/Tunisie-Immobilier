#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
device=$(xcrun simctl list devices available -j | python3 -c '
import json, sys
devices = json.load(sys.stdin)["devices"]
for runtime in reversed(sorted(devices)):
    for device in devices[runtime]:
        if "-iOS-" in runtime and device["name"].startswith("iPhone"):
            print(device["udid"])
            sys.exit(0)
sys.exit("Aucun simulateur iPhone disponible.")
')

DB_PATH=:memory: node ../server/index.mjs &
server_pid=$!
trap 'kill "$server_pid" 2>/dev/null || true' EXIT

curl --fail --retry 10 --retry-connrefused --retry-delay 1 \
  http://127.0.0.1:3000/v1/communes > /dev/null
xcodebuild -project TunisieImmobilier.xcodeproj -scheme TunisieImmobilier \
  -configuration Debug -destination "id=$device" \
  -parallel-testing-enabled NO CODE_SIGNING_ALLOWED=NO test
