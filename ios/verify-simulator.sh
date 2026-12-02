#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
sdk_version=$(xcrun --sdk iphonesimulator --show-sdk-version)
device=$(xcrun simctl list devices available -j | python3 -c '
import json, sys
devices = json.load(sys.stdin)["devices"]
prefix = "com.apple.CoreSimulator.SimRuntime.iOS-" + sys.argv[1].split(".")[0] + "-"
runtimes = sorted(
    (runtime for runtime in devices if runtime.startswith(prefix)),
    key=lambda runtime: tuple(map(int, runtime.removeprefix(prefix).split("-"))),
    reverse=True,
)
for runtime in runtimes:
    for device in devices[runtime]:
        if device["name"].startswith("iPhone"):
            print(device["udid"])
            sys.exit(0)
sys.exit("Aucun simulateur iPhone compatible avec le SDK " + sys.argv[1] + ".")
' "$sdk_version")

DB_PATH=:memory: node ../server/index.mjs &
server_pid=$!
trap 'kill "$server_pid" 2>/dev/null || true' EXIT

curl --fail --retry 10 --retry-connrefused --retry-delay 1 \
  http://127.0.0.1:3000/v1/communes > /dev/null
xcodebuild -project TunisieImmobilier.xcodeproj -scheme TunisieImmobilier \
  -configuration Debug -destination "id=$device" -destination-timeout 60 \
  -derivedDataPath "${1:?Indique le répertoire produit par build-for-testing}" \
  -parallel-testing-enabled NO -test-timeouts-enabled YES \
  -maximum-test-execution-time-allowance 180 CODE_SIGNING_ALLOWED=NO test-without-building
