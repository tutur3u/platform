#!/usr/bin/env bash
# Inspect the finished bundle, including the native delegate in the executable.
set -euo pipefail
# Every check names its problem.
fail() { echo "EASY scene check: $1" >&2; exit 1; }
app="${1:?path to app}"
info="$app/Info.plist"
manifest=UIApplicationSceneManifest
role="$manifest.UISceneConfigurations.UIWindowSceneSessionRoleApplication"
[[ "$(plutil -extract "$manifest.UIApplicationSupportsMultipleScenes" raw -expect bool -o - "$info")" = false ]] ||
  fail "the app allows several windows"
[[ "$(plutil -extract "$role" raw -expect array -o - "$info")" = 1 ]] ||
  fail "expected one window scene"
[[ "$(plutil -extract "$role.0.UISceneDelegateClassName" raw -expect string -o - "$info")" = EASYSceneDelegate ]] ||
  fail "this is another scene delegate"
executable="$(plutil -extract CFBundleExecutable raw -expect string -o - "$info")"
[[ "$executable" =~ ^[A-Za-z0-9_-]+$ ]] || fail "unexpected executable name"
LC_ALL=C grep -aqF EASYSceneDelegate "$app/$executable"
