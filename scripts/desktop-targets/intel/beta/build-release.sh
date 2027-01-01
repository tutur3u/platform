#!/bin/bash
set -euo pipefail
test "$RUNNER_ENVIRONMENT" = github-hosted
test "$RUNNER_ARCH" = X64
test "$(uname -sm)" = 'Darwin x86_64'
test "$(git rev-parse HEAD)" = "$INTEL_HEAD"
tools="$PWD/scripts/desktop-targets/intel/beta"
source "$tools/check.sh"
cd "$RUNNER_TEMP"
mkdir electron-dist
fetch() {
  curl -qfsSL --proto '=https' --proto-redir '=https' --max-time 240 -o "$1" "$2"
}
fetch bun.zip https://github.com/oven-sh/bun/releases/download/bun-v1.5.0/bun-darwin-x64.zip
fetch electron-dist/electron-v45.8.2-darwin-x64.zip https://github.com/electron/electron/releases/download/v45.8.2/electron-v45.8.2-darwin-x64.zip
shasum -a 256 -c - <<'SUMS'
02fc11bf84ae4fc0ff8b63e744f4e25599a277109e144f65b0e2f491bc9e29d5  bun.zip
5f24b6b10fdc4c40ca1ff4927cc4f7f29a3743f63230a4970d10c282f5b8ab2f  electron-dist/electron-v45.8.2-darwin-x64.zip
SUMS
unzip -q bun.zip bun-darwin-x64/bun
export PATH="$RUNNER_TEMP/bun-darwin-x64:$PATH"
test "$(bun --version)" = 1.5.0
cd "$GITHUB_WORKSPACE"
node "$tools/prepare-release.mjs" "$GITHUB_WORKSPACE/source"
cd "$RUNNER_TEMP/beta/apps/desktop/app"
test "$(node -p "require('./package.json').devDependencies.electron")" = 45.8.2
bun run type-check
check engine-refusals node "$tools/../../beta/engine-refusals.mjs" "$PWD"
# Read the prepared release notes in a process with an empty module cache.
node "$GITHUB_WORKSPACE/scripts/desktop-stable/news.mjs" "$RUNNER_TEMP/beta"
bun run build
bun run build:pages
test ! -e engine/lumen
install -m 0755 "$GITHUB_WORKSPACE/apps/lumen/app/dist/service/lumen-darwin-x64" engine/lumen
check real-engine node "$tools/real-check.mjs"
check real-chat node "$tools/unsigned-chat.mjs"
# service.sh unpacked this Bun 1.4.4. The check compares its checksum.
check moved-data env INTEL_BUN="$(echo /private/tmp/intel.*/bun-darwin-x64-baseline/bun)" node "$tools/moved.mjs"
# The checks alone pack nothing.
if [[ "${INTEL_CHECKS:-}" = only ]]; then exit 0; fi
node "$tools/pack.mjs" licences
node_modules/.bin/electron-builder --config packaging/electron-builder.json --mac dir --x64 --publish never -c.electronDist="$RUNNER_TEMP/electron-dist"
app=release/mac/Tuturuuu.app
cmp engine/lumen "$app/Contents/Resources/lumen/lumen"
plutil -replace NSAppTransportSecurity -json '{"NSAllowsArbitraryLoads":false}' "$app/Contents/Info.plist"
# Without a signature, the app must keep the planner closed and write no planner
# or Lumen data.
node "$GITHUB_WORKSPACE/scripts/desktop-canary/signed-use/open.mjs" hands
check unsigned-refusal node "$tools/refusal.mjs"
