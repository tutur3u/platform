#!/bin/bash
set -euo pipefail
test "$RUNNER_ENVIRONMENT" = github-hosted
case "$(uname -sm)" in
  'Darwin x86_64') arch=x64; checksum=b82ea4c62fd08e250cab59d625e75d77cc5b0a3d60c6698ebee4545c88a169c5 ;;
  'Darwin arm64') arch=arm64; checksum=319f221adc5e44ff0ed57e8a441b2284f02b8dc6fc87b8eb92a6a93643fd8080 ;;
  *) exit 1 ;;
esac
cd "$RUNNER_TEMP"
name=node-v24.12.0-darwin-$arch
curl -qfsSL --proto '=https' --proto-redir '=https' --max-time 180 \
  "https://nodejs.org/dist/v24.12.0/$name.tar.gz" -o node.tar.gz
echo "$checksum  node.tar.gz" | shasum -a 256 -c -
tar -xzf node.tar.gz "$name/bin/node"
echo "$RUNNER_TEMP/$name/bin" >> "$GITHUB_PATH"
