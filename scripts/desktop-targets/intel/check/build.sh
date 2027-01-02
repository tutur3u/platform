#!/bin/bash
# Builds the unsigned Intel app of Stable's source and engine, then tries it.
# It holds no secret, signs nothing and offers nothing.
set -euo pipefail
test "$RUNNER_ENVIRONMENT" = github-hosted
test "$(uname -sm)" = 'Darwin x86_64'
here="$PWD/scripts/desktop-targets/intel/check"
out="$RUNNER_TEMP/seen"
mkdir "$out"
read -r source engine < <(node "$here/commits.mjs")
work="$RUNNER_TEMP/intel-check"
mkdir "$work"
cd "$work"
fetch() {
  curl -qfsSL --proto '=https' --proto-redir '=https' --retry 2 --max-time 240 -o "$1" "$2"
}
bun=https://github.com/oven-sh/bun/releases/download
fetch engine-bun.zip "$bun/bun-v1.4.4/bun-darwin-x64-baseline.zip"
fetch app-bun.zip "$bun/bun-v1.5.0/bun-darwin-x64.zip"
mkdir electron-dist
fetch electron-dist/electron-v45.8.2-darwin-x64.zip https://github.com/electron/electron/releases/download/v45.8.2/electron-v45.8.2-darwin-x64.zip
shasum -a 256 -c - <<'SUMS'
d4a155adfbfd09155eb3ba05c9e3a544f39297d7a68616d3c7759f67ab5c47dc  engine-bun.zip
02fc11bf84ae4fc0ff8b63e744f4e25599a277109e144f65b0e2f491bc9e29d5  app-bun.zip
5f24b6b10fdc4c40ca1ff4927cc4f7f29a3743f63230a4970d10c282f5b8ab2f  electron-dist/electron-v45.8.2-darwin-x64.zip
SUMS
unzip -q engine-bun.zip
unzip -q app-bun.zip
unzip -q electron-dist/electron-v45.8.2-darwin-x64.zip -d electron

checkout() {
  git init -q "$1"
  git -C "$1" remote add origin https://github.com/tutur3u/platform.git
  git -C "$1" fetch -q --depth 1 --filter=blob:none origin "$2"
  git -C "$1" sparse-checkout set --no-cone "${@:3}"
  git -C "$1" checkout -q --detach "$2"
}
checkout app-source "$source" /apps/desktop/app/ /apps/lumen/app/ \
  '/apps/*/src/app/**/page.*' '/apps/*/src/app/page.*' /packages/
checkout engine-source "$engine" /apps/lumen/app/

(
  cd engine-source/apps/lumen/app
  clean=(/usr/bin/env -i "PATH=$work/bun-darwin-x64-baseline:$PATH" "HOME=$HOME" "TMPDIR=$TMPDIR" NO_COLOR=1 LUMEN_OFFLINE=1 BUN_RUNTIME_TRANSPILER_CACHE_PATH=0)
  "${clean[@]}" bun install --frozen-lockfile --ignore-scripts
  "${clean[@]}" bun release/service.ts lumen-darwin-x64
)
program="$work/engine-source/apps/lumen/app/dist/service/lumen-darwin-x64"

export PATH="$work/bun-darwin-x64:$PATH"
node "$here/prepare.mjs" app-source "$work/staged" "$program"
app="$work/staged/apps/desktop/app"
cd "$app"
bun install --frozen-lockfile --ignore-scripts
bun run type-check
bun run build
# The list of licences that build:pages writes has to see the engine.
install -m 0755 "$program" engine/lumen
bun run build:pages
node_modules/.bin/electron-builder --config packaging/electron-builder.json --mac dir --x64 --publish never -c.electronDist="$work/electron-dist"

node "$here/start-test.mjs" "$app" "$work/electron/Electron.app/Contents/MacOS/Electron" "$out"
