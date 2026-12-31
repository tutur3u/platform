#!/bin/bash
set -euo pipefail
test "$RUNNER_ENVIRONMENT" = github-hosted
test "$(uname -sm)" = 'Darwin x86_64'
test "$RUNNER_ARCH" = X64
test "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = 0
cd "$RUNNER_TEMP"
curl -qfsSL --proto '=https' --proto-redir '=https' --max-time 180 -o intel-age.tar.gz https://github.com/FiloSottile/age/releases/download/v1.4.0/age-v1.4.0-darwin-amd64.tar.gz
echo '1e85787809b37cd1917f67029f47f47ee9c9940545beb1f60e08ee5feac3fade  intel-age.tar.gz' | shasum -a 256 -c -
tar -xzf intel-age.tar.gz age/age
test "$(lipo -archs age/age)" = x86_64
