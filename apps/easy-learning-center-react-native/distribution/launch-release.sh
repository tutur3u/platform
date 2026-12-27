#!/usr/bin/env bash
# Runs only in the credential-free compile job, after both compiles.
set -euo pipefail
source distribution/common.sh
refuse_credentials
read_build "$1" "$2"
export APP_VARIANT="$flavor" EASY_BUILD_NUMBER="$number" CI=1
out="${EASY_BUILD_DIR:?}/ios-$flavor-$number"
shopt -s nullglob
cd "$out"
same_file unsigned.tar.gz "$DEVICE_SHA"
same_file simulator.tar.gz "$SIMULATOR_SHA"
python3 - <<'PYTHON'
import pathlib, tarfile
for name in ('unsigned.tar.gz', 'simulator.tar.gz'):
    with tarfile.open(name) as archive:
        for item in archive:
            path = pathlib.PurePosixPath(item.name)
            if path.is_absolute() or '..' in path.parts or not (item.isfile() or item.isdir()):
                raise SystemExit('Unexpected archive member')
        archive.extractall(filter='data')
PYTHON
apps=(EASY.xcarchive/Products/Applications/*.app)
tests=(*.xctestrun)
[[ ${#apps[@]} = 1 && ${#tests[@]} = 1 ]] || fail "missing launch inputs"
sim="Release-iphonesimulator/$(basename "${apps[0]}")"
bash "$OLDPWD/distribution/check-ios-scene.sh" "$sim"
cmp "${apps[0]}/EXConstants.bundle/app.config" "$sim/EXConstants.bundle/app.config"
cp "${apps[0]}/main.jsbundle" "$sim/main.jsbundle"
codesign --force --sign - "$sim"
cmp "${apps[0]}/main.jsbundle" "$sim/main.jsbundle"
device="$(xcrun simctl list devices available -j | python3 -c '
import json,sys
devices=json.load(sys.stdin)["devices"]
print(next(d["udid"] for runtime, phones in devices.items() if ".iOS-27-" in runtime for d in phones if d["name"].startswith("iPhone")))
')"
xcodebuild test-without-building -xctestrun "${tests[0]}" \
  -destination "platform=iOS Simulator,id=$device" -parallel-testing-enabled NO \
  -collect-test-diagnostics never -test-timeouts-enabled YES \
  -default-test-execution-time-allowance 240 -maximum-test-execution-time-allowance 240 \
  -only-testing:EASYLaunchTests/EASYLaunchTests/testReleaseLaunch | tee "$out/launch.log"
grep -Eq 'Test [Cc]ase .*testReleaseLaunch.* passed' "$out/launch.log" || fail "missing release launch result"
