#!/usr/bin/env bash
set -euo pipefail
[[ $RUNNER_ENVIRONMENT == github-hosted && $(uname -sm) == 'Linux x86_64' ]]
tools=$(cd "$(dirname "$0")" && pwd)
app=$(realpath "$1")
output=$(realpath -m "$2")
digest=$3
[[ $BETA_ELECTRON_DIST == /* && -x $BETA_ELECTRON_DIST/electron ]]
[[ $digest == none || $digest =~ ^[0-9a-f]{64}$ ]]
work=$(mktemp -d "$RUNNER_TEMP/linux-beta.XXXXXXXX")
cd "$app"
if [[ $digest == none ]]; then
  [[ ! -e engine/lumen ]]
else
  echo "$digest  engine/lumen" | sha256sum -c -
  test -x engine/lumen
  test -s engine/guardian.cjs
fi
bun install --frozen-lockfile --ignore-scripts
bun run build
test ! -e staged-store.test.mjs
cp "$tools/../../store/staged-check.mjs" staged-store.test.mjs
bun test ./staged-store.test.mjs
rm staged-store.test.mjs
bun run build:pages
node - "$digest" <<'NODE'
const builder = require('./packaging/electron-builder.json');
const app = require('./package.json');
if (builder.appId !== 'com.tuturuuu.desktop' || builder.productName !== 'Tuturuuu' ||
    app.productName !== 'Tuturuuu') throw new Error('Unexpected product identity');
builder.linux = {
  executableName: 'tuturuuu',
  extraResources: process.argv[2] === 'none' ? [] : [{from:'engine',to:'lumen',filter:['lumen','guardian.cjs']}],
};
require('node:fs').writeFileSync('linux.json', JSON.stringify(builder), {flag:'wx'});
NODE
export CSC_IDENTITY_AUTO_DISCOVERY=false
node_modules/.bin/electron-builder --config linux.json -c.electronDist="$BETA_ELECTRON_DIST" --linux dir --x64 --publish never
bundle=release/linux-unpacked
if [[ $digest != none ]]; then
  cmp engine/lumen "$bundle/resources/lumen/lumen"
  cmp engine/guardian.cjs "$bundle/resources/lumen/guardian.cjs"
  LC_ALL=C readelf -h engine/lumen | grep -E 'Machine: +Advanced Micro Devices X86-64$'
fi
addon=$bundle/resources/app.asar.unpacked/node_modules/better-sqlite3-multiple-ciphers/prebuilds/linux-x64.node
for binary in "$bundle/tuturuuu" "$addon"; do
  LC_ALL=C readelf -h "$binary" | grep -E 'Machine: +Advanced Micro Devices X86-64$'
done
version=$(node -p "require('./package.json').version")
file=Tuturuuu-linux-x64.deb
bash "$tools/package.sh" "$bundle" "$version" "$work/$file" assets/app-icons/plain/light.png
cd "$work"
sha256sum "$file" > SHA256SUMS
bash "$tools/prove.sh" "$work/$file" "$version-1" "$digest" "$app"
sha256sum -c SHA256SUMS
mkdir -p "$output"
test ! -e "$output/$file"
install -m600 "$file" "$output/$file"
cmp "$file" "$output/$file"
stat -c '%s bytes' "$output/$file"
cat SHA256SUMS
