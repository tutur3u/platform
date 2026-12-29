#!/usr/bin/env bash
# Compiles the Flutter app for the simulator, which runs only debug builds, and
# a helper: the same app, started by flutter-data.dart. Makes a second copy of
# both with a higher number. Run it from apps/mobile of a throwaway checkout; it
# changes files there.
#
#   build-flutter.sh <number> <higher number> <output folder>
#
# The folder gets flutter.app, flutter-data.app, next-flutter.app and
# next-flutter-data.app.
set -euo pipefail

number="${1:?number}"; higher="${2:?higher number}"; output="${3:?output folder}"
[ "${GITHUB_ACTIONS:-}" = true ] || { echo 'This compiles only on GitHub.' >&2; exit 1; }
scripts=../../scripts/mobile-deployment

# Names under .invalid never resolve, so this app reaches no service.
cat > .env.github <<'SETTINGS'
NEXT_PUBLIC_SUPABASE_URL=https://supabase.upgrade-test.invalid
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=placeholder
API_BASE_URL=https://upgrade-test.invalid
TURNSTILE_BASE_URL=https://upgrade-test.invalid
TURNSTILE_SITE_KEY=placeholder
SETTINGS
# Xcode needs this file to exist. A later build phase puts in the one that
# belongs to the flavor.
python3 "$scripts/firebase-service-config.py" --platform ios
flutter config --no-enable-swift-package-manager > /dev/null
flutter pub get
# The store build leaves out both parts as well.
ruby "$scripts/omit-broadcast-extension.rb" ios/Runner.xcodeproj
swift "$scripts/omit-watch-targets.swift" ios/Runner.xcodeproj
(cd ios && pod install --repo-update)
cp "$(dirname "$0")/flutter-data.dart" lib/upgrade_test_data.dart
mkdir -p "$output"

# Compiles <start file> to <name>.app and next-<name>.app.
compile() {
  local apps next="$output/next-$2.app"
  flutter build ios --simulator --debug --flavor production --target "$1" \
    --dart-define-from-file=.env.github --dart-define=IOS_LIVE_SCREEN_BROADCAST_ENABLED=false \
    --build-name=0.27.63 --build-number="$number"
  shopt -s nullglob
  apps=(build/ios/iphonesimulator/*.app)
  [ "${#apps[@]}" -eq 1 ] || { echo "Expected one app, found ${#apps[@]}." >&2; exit 1; }
  ditto "${apps[0]}" "$output/$2.app"
  ditto "${apps[0]}" "$next"
  /usr/libexec/PlistBuddy -c "Set :CFBundleVersion $higher" "$next/Info.plist"
  codesign --force --sign - --preserve-metadata=identifier,entitlements,flags "$next"
}
compile lib/main_production.dart flutter
compile lib/upgrade_test_data.dart flutter-data
code=Frameworks/App.framework/flutter_assets/kernel_blob.bin
[ -s "$output/flutter.app/$code" ]
if cmp -s "$output/flutter.app/$code" "$output/flutter-data.app/$code"; then
  echo 'The helper has the same code as the app.' >&2
  exit 1
fi
rm -rf build
