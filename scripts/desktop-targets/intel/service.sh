#!/bin/bash
# Build from a clean tree so the manifest identifies every compiler input.
set -euo pipefail
umask 077
test "$GITHUB_ACTIONS" = true
test "$RUNNER_ENVIRONMENT" = github-hosted
test "$RUNNER_ARCH" = X64
test "$(uname -sm)" = 'Darwin x86_64'
test "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = 0
test "$(git rev-parse HEAD)" = "$INTEL_HEAD"
test -z "$(git status --porcelain --untracked-files=all -- apps/lumen/app)"
source scripts/desktop-targets/intel/beta/check.sh
# A release builds the proven engine from its own commit of main, in this same
# folder. A diagnostic builds the engine of the pull request, to prove a new one,
# or runs only the checks of a release, with the proven engine.
checks=${INTEL_CHECKS:-}
[[ -z "$checks" || "$checks $GITHUB_EVENT_NAME" = 'only pull_request' ]] || exit 1
proven=
if [[ "$GITHUB_EVENT_NAME" = workflow_dispatch || "$checks" = only ]]; then
  proven=1
fi
engine=$INTEL_HEAD
if [[ -n "$proven" ]]; then
  read -r engine tree < <(node scripts/desktop-targets/intel/beta/engine-source.mjs)
  [[ "$engine $tree" =~ ^[0-9a-f]{40}\ [0-9a-f]{40}$ ]] || exit 1
  git fetch --quiet --no-tags --depth 1 --filter=blob:none origin "$engine"
  test "$(git rev-parse "$engine:apps/lumen/app")" = "$tree"
  git checkout --quiet --detach "$engine"
fi
git rev-parse HEAD HEAD:apps/lumen/app
work=$(mktemp -d /private/tmp/intel.XXXXXXXX)
mkdir "$work/home" "$work/tmp"
(
  cd "$work"
  curl -qfsSL --proto '=https' --proto-redir '=https' --max-time 180 \
    https://github.com/oven-sh/bun/releases/download/bun-v1.4.4/bun-darwin-x64-baseline.zip -o bun.zip
  echo 'd4a155adfbfd09155eb3ba05c9e3a544f39297d7a68616d3c7759f67ab5c47dc  bun.zip' | shasum -a 256 -c -
  unzip -q bun.zip bun-darwin-x64-baseline/bun
  echo 'c35307c7d45d65c5a385a58c4a6cb0bb9499e4e626abdee207c177a77ba666ab  bun-darwin-x64-baseline/bun' | shasum -a 256 -c -
)
cd apps/lumen/app
test "$(node -p "require('./package.json').version")" = 0.7.3
clean=(/usr/bin/env -i "PATH=$work/bun-darwin-x64-baseline:$PATH" "HOME=$work/home" "TMPDIR=$work/tmp" "EXPECTED_SOURCE_COMMIT=$engine" LUMEN_KEYCHAIN=off NO_COLOR=1)
"${clean[@]}" bun install --frozen-lockfile --ignore-scripts
"${clean[@]}" BUN_CONFIG_NO_INSTALL=1 bun test ./test/service-targets.test.ts
program=dist/service/lumen-darwin-x64
build=("${clean[@]}" BUN_CONFIG_NO_INSTALL=1 BUN_RUNTIME_TRANSPILER_CACHE_PATH=0 LUMEN_OFFLINE=1 bun release/service.ts lumen-darwin-x64)
if [[ "$checks" = only ]]; then
  # The proven engine has passed its own tests. Its checksum is compared below.
  "${build[@]}"
else
  "${clean[@]}" BUN_CONFIG_NO_INSTALL=1 BUN_RUNTIME_TRANSPILER_CACHE_PATH=0 python3 release/service-check/check.py
  # A second compiler process gets its own temporary folder. Keep the first
  # receipt and binary intact until both comparisons pass.
  mv "$program" "$work/first"
  mv "$program.json" "$work/first.json"
  "${build[@]}"
  cmp "$work/first" "$program"
  cmp "$work/first.json" "$program.json"
  echo 'Two identical Intel programs and manifests'
fi
test "$(lipo -archs "$program")" = x86_64
python3 - "$program" "$engine" <<'PY'
import hashlib
import json
from pathlib import Path
import sys

program = Path(sys.argv[1])
data = program.read_bytes()
record = json.loads(Path(str(program) + '.json').read_text())
if (record['target'] != 'darwin-x64' or record['commit'] != sys.argv[2]
        or record['sha256'] != hashlib.sha256(data).hexdigest() or record['size'] != len(data)):
    raise SystemExit('Wrong Intel service record')
start = data.index(b'Open-source notices for Lumen service')
notice = data[start:data.index(b'\0', start)]
print('Intel service', json.dumps(record, sort_keys=True))
print('Intel notices', len(notice), hashlib.sha256(notice).hexdigest())
PY
# The programs are ignored by Git, so they stay when the tools come back.
git checkout --quiet --detach "$INTEL_HEAD"
test "$(git rev-parse HEAD)" = "$INTEL_HEAD"
test -z "$(git status --porcelain --untracked-files=no)"
test -s "$program"

if [[ -n "$proven" ]]; then
  tests="$GITHUB_WORKSPACE/scripts/desktop-targets/intel/beta"
  export INTEL_BUN="$work/bun-darwin-x64-baseline/bun"
  check runtime node --test "$tests/runtime-check.mjs"
  (
    cd "$GITHUB_WORKSPACE/legacy/apps/lumen/app"
    "${clean[@]}" bun install --frozen-lockfile --ignore-scripts
  )
  check old-data node "$tests/legacy.mjs"
  (
    cd "$GITHUB_WORKSPACE/scripts/desktop-targets/beta"
    check contract node --test service.test.mjs identity.test.mjs
  )
fi
