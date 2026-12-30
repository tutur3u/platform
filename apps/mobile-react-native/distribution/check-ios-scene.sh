#!/usr/bin/env bash
# Inspect the finished bundle, including the native delegate in the executable.
set -euo pipefail
app="${1:?path to app}"
info="$app/Info.plist"
manifest=UIApplicationSceneManifest
role="$manifest.UISceneConfigurations.UIWindowSceneSessionRoleApplication"
[[ "$(plutil -extract "$manifest.UIApplicationSupportsMultipleScenes" raw -expect bool -o - "$info")" = false ]]
[[ "$(plutil -extract "$role" raw -expect array -o - "$info")" = 1 ]]
[[ "$(plutil -extract "$role.0.UISceneDelegateClassName" raw -expect string -o - "$info")" = TuturuuuSceneDelegate ]]
executable="$(plutil -extract CFBundleExecutable raw -expect string -o - "$info")"
[[ "$executable" =~ ^[A-Za-z0-9_-]+$ ]]
LC_ALL=C grep -aqF TuturuuuSceneDelegate "$app/$executable"
