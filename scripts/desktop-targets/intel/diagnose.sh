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
bun run package:mac --x64 -c.electronDist="$root/electron-dist"
apps=(release/mac/*.app)
test "${#apps[@]}" = 1
contents="${apps[0]}/Contents"
resources="$contents/Resources"
exe=$(plutil -extract CFBundleExecutable raw -o - "$contents/Info.plist")
cmp engine/lumen "$resources/lumen/lumen"
for file in "$contents/MacOS/$exe" "$resources/lumen/lumen" \
  "$contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework" \
  "$resources/app.asar.unpacked/node_modules/better-sqlite3-multiple-ciphers/prebuilds/darwin-x64.node"; do
  test -f "$file" && test ! -L "$file" || exit 1
  lipo -info "$file"
  test "$(lipo -archs "$file")" = x86_64
  shasum -a 256 "$file"
done
