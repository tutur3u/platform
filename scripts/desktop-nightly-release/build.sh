#!/bin/bash
set -euo pipefail
test "$(bun --version)" = 1.5.0
test "$(node -p "require('./package.json').devDependencies.electron")" = 45.8.2
bun install --no-cache --frozen-lockfile --ignore-scripts
bun run build
bun run build:pages
# The engine comes in the signing job, so its licences and sources go in here.
node "$GITHUB_WORKSPACE/tools/scripts/desktop-nightly-release/licences.mjs"
node_modules/.bin/electron-builder --config packaging/electron-builder.json --mac dir --arm64 --publish never -c.electronDist="$RUNNER_TEMP/electron-dist"
