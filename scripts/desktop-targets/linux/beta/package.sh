#!/usr/bin/env bash
set -euo pipefail
tools=$(cd "$(dirname "$0")/.." && pwd)
bundle=$1
version=$2
out=$3
icon=$4
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
[[ ! -e $out && -x $bundle/tuturuuu ]]
root=$(mktemp -d)
trap 'rm -rf -- "$root"' EXIT
chmod 755 "$root"
mkdir -p "$root/DEBIAN" "$root/opt" "$root/usr/share/applications"
cp -R "$bundle" "$root/opt/tuturuuu-desktop"
chmod -R a-s,go-w,a+rX "$root/opt"
cat > "$root/DEBIAN/control" <<CONTROL
Package: tuturuuu-desktop
Version: $version-1
Section: utils
Priority: optional
Architecture: amd64
Maintainer: Tuturuuu <support@tuturuuu.com>
Homepage: https://tuturuuu.com/download
Depends: libgtk-3-0t64 | libgtk-3-0, libnss3, libasound2t64 | libasound2, libgbm1, libsecret-1-0, libxss1, libxtst6, libx11-xcb1, libnotify4
Description: Tuturuuu desktop (Beta)
CONTROL
cat > "$root/usr/share/applications/com.tuturuuu.desktop.desktop" <<'DESKTOP'
[Desktop Entry]
Type=Application
Name=Tuturuuu
Exec=/opt/tuturuuu-desktop/tuturuuu %U
Icon=com.tuturuuu.desktop
Terminal=false
Categories=Office;
MimeType=x-scheme-handler/com.tuturuuu.desktop;
DESKTOP
install -Dm644 "$icon" "$root/usr/share/pixmaps/com.tuturuuu.desktop.png"
# Share the path-scoped rule with Nightly. Beta owns its installation lifecycle.
mkdir -p "$root/usr/share/tuturuuu-desktop"
adapt() {
  sed 's/tuturuuu-nightly/tuturuuu-desktop/g' "$1" > "$2"
  ! grep -q 'tuturuuu-nightly' "$2"
}
adapt "$tools/apparmor.profile" "$root/usr/share/tuturuuu-desktop/apparmor.profile"
install -m755 "$tools/beta/policy.sh" "$root/DEBIAN/postinst"
install -m755 "$root/DEBIAN/postinst" "$root/DEBIAN/prerm"
dpkg-deb --build --root-owner-group -Zxz -z5 "$root" "$out"
