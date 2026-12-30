#!/usr/bin/env bash
set -euo pipefail
bundle=$1
version=$2
output=$3
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+-[1-9][0-9]*$ ]]
[[ ! -e $output && -x $bundle/tuturuuu && -x $bundle/resources/lumen/lumen ]]
root=$(mktemp -d)
trap 'rm -rf -- "$root"' EXIT
chmod 755 "$root"
mkdir -p "$root/DEBIAN" "$root/opt" "$root/usr/share/applications"
cp -R "$bundle" "$root/opt/tuturuuu-nightly"
echo "$version" > "$root/opt/tuturuuu-nightly/package-version"
# Never install setuid binaries or writable application files.
chmod -R a-s,go-w,a+rX "$root/opt"
cat > "$root/DEBIAN/control" <<CONTROL
Package: tuturuuu-nightly
Version: $version
Section: utils
Priority: optional
Architecture: amd64
Maintainer: Tuturuuu <support@tuturuuu.com>
Depends: libgtk-3-0t64 | libgtk-3-0, libnss3, libasound2t64 | libasound2, libgbm1, libsecret-1-0, libxss1, libxtst6, libx11-xcb1, libnotify4
Description: Tuturuuu desktop (Nightly)
CONTROL
cat > "$root/usr/share/applications/com.tuturuuu.desktop.nightly.desktop" <<'DESKTOP'
[Desktop Entry]
Type=Application
Name=Tuturuuu (Nightly)
Exec=/opt/tuturuuu-nightly/tuturuuu %U
Terminal=false
Categories=Office;
MimeType=x-scheme-handler/com.tuturuuu.desktop.nightly;
DESKTOP
tools=$(dirname "$0")
install -Dm644 "$tools/apparmor.profile" "$root/usr/share/tuturuuu-nightly/apparmor.profile"
install -m755 "$tools/policy.sh" "$root/DEBIAN/postinst"
install -m755 "$tools/policy.sh" "$root/DEBIAN/prerm"
dpkg-deb --build --root-owner-group -Zgzip -z1 "$root" "$output"
