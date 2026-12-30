#!/bin/bash
set -euo pipefail
test "${GITHUB_ACTIONS:-}" = true
test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
test "$(node -p 'process.platform+"-"+process.arch')" = darwin-x64
git rev-parse HEAD HEAD:apps/lumen/app HEAD:apps/desktop/app
root="$RUNNER_TEMP/intel"
mkdir "$root"
# Separate package roots keep workspace dependencies out of the probe.
cp -R apps/lumen/app "$root/engine"
cp -R apps/desktop/app "$root/desktop"
cd "$root"
fetch() {
  curl -qfsSL --proto '=https' --proto-redir '=https' --retry 2 --max-time 240 -o "$1" "$2"
}
mkdir electron-dist
fetch bun.zip https://github.com/oven-sh/bun/releases/download/bun-v1.4.4/bun-darwin-x64.zip
fetch electron-dist/electron-v45.8.2-darwin-x64.zip https://github.com/electron/electron/releases/download/v45.8.2/electron-v45.8.2-darwin-x64.zip
shasum -a 256 -c - <<'SUMS'
50a3491f73abc2fe81673171a85762d3bc2cc1680ccecadd983de99adf77977e  bun.zip
5f24b6b10fdc4c40ca1ff4927cc4f7f29a3743f63230a4970d10c282f5b8ab2f  electron-dist/electron-v45.8.2-darwin-x64.zip
SUMS
unzip -q bun.zip
export PATH="$root/bun-darwin-x64:$PATH"
test "$(command -v bun)" = "$root/bun-darwin-x64/bun"
test "$(bun --version)" = 1.4.4
cd engine
bun install --frozen-lockfile --ignore-scripts
# The release driver has no Intel target. Use its unchanged bundler with
# stock Intel Bun only for inspection. Never start or export this program.
echo '1a5c515872dd5c1ea130b2d3c8177a9050f7b8525629c5ef3e4b9ba5308cdb25  release/build.ts' | shasum -a 256 -c -
sed '/^const targets = {$/,/^} as const;$/c\
const targets = { "lumen-darwin-x64": "bun-darwin-x64" } as const;
' release/build.ts > release/intel-diagnostic.ts
bun release/intel-diagnostic.ts --compile-only
cd "$root/desktop"
cp ../engine/dist/preview/lumen-darwin-x64 engine/lumen
test "$(node -p "require('./package.json').devDependencies.electron")" = 45.8.2
bun install --frozen-lockfile --ignore-scripts
# Only disposable package metadata changes. Both apps use the same source
# and engine. No update check, feed access or program launch happens here.
probe="$GITHUB_WORKSPACE/scripts/desktop-targets/intel"
node --test "$probe/pair.test.mjs"
for build in 1 2; do
  node "$probe/pair.mjs" prepare "$build"
  bun run package:mac --x64 -c.electronDist="$root/electron-dist"
  mv release/mac "$root/package-$build"
done
node "$probe/pair.mjs" inspect
