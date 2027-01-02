#!/bin/bash
# Builds the unsigned Linux package of Stable's source and engine, installs it on
# the runner and tries it. It holds no secret, signs nothing and offers nothing.
set -euo pipefail
test "$RUNNER_ENVIRONMENT" = github-hosted
test "$(uname -sm)" = 'Linux x86_64'
here="$PWD/scripts/desktop-targets/linux/check"
targets="$PWD/scripts/desktop-targets"
out="$RUNNER_TEMP/seen"
mkdir "$out"
read -r source engine < <(node "$targets/check/commits.mjs")
work="$RUNNER_TEMP/linux-check"
mkdir "$work"
node --test "$targets/store/system-store.test.mjs" "$targets/source.test.mjs"
cd "$work"
fetch() {
  curl -qfsSL --proto '=https' --proto-redir '=https' --retry 2 --max-time 240 -o "$1" "$2"
}
bun=https://github.com/oven-sh/bun/releases/download
fetch compiler.zip "$bun/bun-v1.4.4/bun-linux-x64.zip"
fetch runtime.zip "$bun/bun-v1.4.4/bun-linux-x64-baseline.zip"
fetch app-bun.zip "$bun/bun-v1.5.0/bun-linux-x64.zip"
fetch electron.zip https://github.com/electron/electron/releases/download/v45.8.2/electron-v45.8.2-linux-x64.zip
sha256sum -c - <<'SUMS'
bf8ccbfb2b0b80159e0f9a6d15c55317add8077534dbc6130a3edb52fccb395c  compiler.zip
e0446eb55995772eb9894bebae9a6be368d985a8b9271ee124486f9946eedd76  runtime.zip
a88270d43012c3dd0bf41f1977af753851c383b179c889ae1dba822c43533b8e  app-bun.zip
fac4e412c83c71d4fe78c098aba46486db84e76e7511bce28dfe914ee2c737a3  electron.zip
SUMS
mkdir engine-bun app-bun cache
unzip -q compiler.zip -d engine-bun
unzip -q runtime.zip
unzip -q app-bun.zip -d app-bun
unzip -q electron.zip -d electron
# The compiler takes the runtime it builds for from its cache.
cp bun-linux-x64-baseline/bun cache/bun-linux-x64-baseline-v1.4.4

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
  clean=(/usr/bin/env -i "PATH=$work/engine-bun/bun-linux-x64:/usr/bin:/bin" "HOME=$HOME" NO_COLOR=1 LUMEN_OFFLINE=1 BUN_RUNTIME_TRANSPILER_CACHE_PATH=0 "BUN_INSTALL_CACHE_DIR=$work/cache")
  "${clean[@]}" bun install --frozen-lockfile --ignore-scripts
  "${clean[@]}" bun release/service.ts lumen-linux-x64
)
program="$work/engine-source/apps/lumen/app/dist/service/lumen-linux-x64"
digest=$(sha256sum "$program" | cut -d' ' -f1)

export PATH="$work/app-bun/bun-linux-x64:$PATH"
node "$targets/beta/prepare.mjs" app-source "$work/staged" "$source"
app="$work/staged/apps/desktop/app"
install -m 0755 "$program" "$app/engine/lumen"
version=$(node -p "require('$app/package.json').version")
engine_version=$(node -p "require('$work/engine-source/apps/lumen/app/package.json').version")
node "$targets/beta/stage.mjs" "$app" linux "$digest" "$engine_version" "$source"
cd "$app"
bun install --frozen-lockfile --ignore-scripts
bun run type-check
bun run build
cp "$targets/store/staged-check.mjs" staged-store.test.mjs
bun test ./staged-store.test.mjs
rm staged-store.test.mjs
bun run build:pages
node - <<'NODE'
const builder = require('./packaging/electron-builder.json');
builder.linux = {
  executableName: 'tuturuuu',
  extraResources: [{ from: 'engine', to: 'lumen', filter: ['lumen', 'guardian.cjs'] }],
};
require('node:fs').writeFileSync('linux.json', JSON.stringify(builder), { flag: 'wx' });
NODE
CSC_IDENTITY_AUTO_DISCOVERY=false node_modules/.bin/electron-builder --config linux.json --linux dir --x64 --publish never -c.electronDist="$work/electron"
bash "$targets/linux/beta/package.sh" release/linux-unpacked "$version" "$work/Tuturuuu.deb" assets/app-icons/plain/light.png

sudo apt-get update -qq
sudo apt-get install -y -qq --no-install-recommends apparmor xvfb xauth x11-utils openbox \
  dbus-x11 gnome-keyring gcr libsecret-tools imagemagick lsof procps xdotool \
  libkf5wallet-bin kwalletmanager tesseract-ocr tesseract-ocr-eng >/dev/null
sudo apt-get install -y -qq --no-install-recommends "$work/Tuturuuu.deb" >/dev/null

# A copy of Electron with cookies encrypted as in the app, which writes one
# made-up cookie and ends.
cp -R "$work/electron" "$work/probe"
mkdir -p "$work/probe/resources/app"
cat >"$work/probe/resources/app/package.json" <<'JSON'
{ "name": "cookie-probe", "main": "main.js" }
JSON
cat >"$work/probe/resources/app/main.js" <<'JS'
const { app, safeStorage, session } = require('electron');
app.setPath('userData', process.env.PROBE_DATA);
app.whenReady().then(async () => {
  // Says whether the first store works while the second one has fallen back.
  if (process.env.PROBE_SECOND) {
    const first = safeStorage.isEncryptionAvailable();
    const backend = safeStorage.getSelectedStorageBackend();
    const sealed = await safeStorage.encryptStringAsync('x');
    const tag = sealed.subarray(0, 3).toString();
    console.log(`first store: ${first} ${backend}; second seals: ${tag}`);
    app.exit(first && backend === 'gnome_libsecret' && tag === 'v10' ? 0 : 1);
    return;
  }
  const { cookies } = session.defaultSession;
  await cookies.set({
    url: 'https://example.invalid',
    name: 'made-up',
    value: 'made-up',
    expirationDate: Date.now() / 1000 + 3600,
  });
  await cookies.flushStore();
  app.quit();
});
JS
node - "$work/probe/electron" <<'NODE'
const { createRequire } = require('node:module');
const here = createRequire(process.cwd() + '/package.json');
const builder = createRequire(here.resolve('electron-builder'));
const dependency = createRequire(builder.resolve('app-builder-lib'));
const { flipFuses, FuseV1Options, FuseVersion } = dependency('@electron/fuses');
flipFuses(process.argv[2], {
  version: FuseVersion.V1,
  [FuseV1Options.EnableCookieEncryption]: true,
});
NODE

# The installed app has to have cookie encryption on, as the probe does.
node "$targets/beta/fuses.mjs" /opt/tuturuuu-desktop/tuturuuu

# Every state is tried, then the run fails if one of them failed.
failed=0
for mode in store second none locked dismissed kwallet; do
  HOME=$(mktemp -d) xvfb-run -a -s '-screen 0 1280x800x24' bash "$here/session.sh" "$mode" "$out" "$work/probe" || failed=1
done

node "$targets/check/records.mjs" "$app" /opt/tuturuuu-desktop/resources/lumen/lumen "$work/electron/electron"
test "$failed" = 0
