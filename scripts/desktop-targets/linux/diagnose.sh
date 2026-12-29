#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C
[[ $(uname -sm) == 'Linux x86_64' && $(git rev-parse HEAD) == "$GITHUB_SHA" ]]
git rev-parse HEAD HEAD:apps/desktop/app HEAD:apps/lumen/app
tools="$PWD/scripts/desktop-targets/linux"
source_dir="$PWD/apps/lumen/app"
work=$(mktemp -d "$RUNNER_TEMP/linux.XXXXXXXX")
export BUN_INSTALL_CACHE_DIR="$work/cache"
mkdir "$BUN_INSTALL_CACHE_DIR"
cp -R apps/lumen/app "$work/engine"
cp -R apps/desktop/app "$work/desktop"
cp scripts/lumen-release/runtimes.json "$work/pins.json"
cd "$work"
pin() { node -p "require('./pins.json').$1"; }
version=$(pin bun)
runtime=bun-linux-x64-baseline
fetch() {
  curl -qfsSL --proto '=https' --proto-redir '=https' --retry 2 --max-time 180 \
    -o "$1.zip" "https://github.com/oven-sh/bun/releases/download/bun-v$version/$1.zip"
  echo "$2  $1.zip" | sha256sum -c -
  unzip -q "$1.zip"
}
fetch bun-linux-x64 "$(pin compiler)"
fetch "$runtime" "$(pin "files['$runtime'].archive")"
export PATH="$work/bun-linux-x64:$PATH"
[[ $(bun --version) == "$version" ]]
cache_file="$BUN_INSTALL_CACHE_DIR/$runtime-v$version"
cp "$runtime/bun" "$cache_file"
check_runtime() {
  echo "$(pin "files['$runtime'].program")  $cache_file" | sha256sum -c -
}
check_runtime
(
  cd engine
  bun install --frozen-lockfile --ignore-scripts
  # Keep the source checkout clean and preserve the commit in the service manifest.
  mv node_modules "$source_dir/"
  cd "$source_dir"
  bun release/service.ts lumen-linux-x64
)
check_runtime
cd desktop
service="$source_dir/dist/service/lumen-linux-x64"
node - "$service" <<'NODE'
const fs = require('node:fs');
const file = process.argv[2];
const record = JSON.parse(fs.readFileSync(file + '.json'));
const bytes = fs.readFileSync(file);
if (record.commit !== process.env.GITHUB_SHA || record.target !== 'linux-x64' ||
    record.size !== bytes.length ||
    record.sha256 !== require('node:crypto').createHash('sha256').update(bytes).digest('hex'))
  throw new Error('Invalid Linux service manifest');
NODE
install -m 755 "$service" engine/lumen
bun install --frozen-lockfile --ignore-scripts
bun run build
bun run build:pages
node <<'NODE'
const config = require('./packaging/electron-builder.json');
config.linux = {
  executableName: 'tuturuuu',
  extraResources: config.mac.extraResources,
};
require('node:fs').writeFileSync('linux.json', JSON.stringify(config));
NODE
export CSC_IDENTITY_AUTO_DISCOVERY=false
node_modules/.bin/electron-builder --config linux.json --linux dir --x64 --publish never
out=release/linux-unpacked
resources=$out/resources
cmp engine/lumen "$resources/lumen/lumen"
cmp engine/guardian.cjs "$resources/lumen/guardian.cjs"
test -s "$resources/app.asar"
addon=$resources/app.asar.unpacked/node_modules/better-sqlite3-multiple-ciphers/prebuilds/linux-x64.node
for binary in "$out/tuturuuu" "$resources/lumen/lumen" "$addon"; do
  readelf -h "$binary" | grep -E 'Machine: +Advanced Micro Devices X86-64$'
  sha256sum "$binary"
  stat -c '%s bytes %n' "$binary"
done
test -x "$out/tuturuuu"
test -x "$resources/lumen/lumen"
sha256sum "$resources/app.asar" "$resources/lumen/guardian.cjs"
echo 'Unsigned Linux x64 directory inspected'
bash "$tools/rehearse.sh" "$PWD/$out" "$(node -p "require('./package.json').version")" "$service.json"
