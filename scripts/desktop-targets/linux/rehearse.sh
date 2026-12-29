#!/usr/bin/env bash
set -euo pipefail
[[ $RUNNER_ENVIRONMENT == github-hosted && $(id -u) != 0 ]]
tools=$(dirname "$0")
bundle=$1
version=$2
manifest=$3
sudo apt-get update -qq
sudo apt-get install -y --no-install-recommends apparmor apt-utils xvfb xauth xdotool dbus-x11 \
  libgtk-3-0t64 libnss3 libasound2t64 libgbm1 libsecret-1-0 libxss1 libxtst6 libx11-xcb1 libnotify4
work=$(mktemp -d)
export GNUPGHOME="$work/keys"
mkdir -m700 "$GNUPGHOME"
trap 'gpgconf --kill gpg-agent; rm -rf -- "$work"' EXIT
gpg --batch --pinentry-mode loopback --passphrase '' --quick-gen-key \
  'Ephemeral package test' ed25519 sign 1d
gpg --export > "$work/test.gpg"
chmod 755 "$work"
mkdir -m700 "$work/profile"
policy=/etc/apparmor.d/tuturuuu-nightly
profiles=/sys/kernel/security/apparmor/profiles
[[ ! -e $policy && ! -L $policy ]]
for revision in 1 2; do
  expected="$version-$revision"
  repo="$work/repo-$revision"
  mkdir "$repo"
  cd "$repo"
  file=Tuturuuu-linux-x64.deb
  bash "$tools/package.sh" "$bundle" "$expected" "$file"
  [[ $(dpkg-deb -f "$file" Package) == tuturuuu-nightly ]]
  [[ $(dpkg-deb -f "$file" Version) == "$expected" ]]
  [[ $(dpkg-deb -f "$file" Architecture) == amd64 ]]
  sha256sum "$file" > SHA256SUMS
  gpg --batch --digest-algo SHA512 --detach-sign SHA256SUMS
  gpgv --keyring "$work/test.gpg" SHA256SUMS.sig SHA256SUMS
  sed 's/^./X/' SHA256SUMS > changed
  if gpgv --keyring "$work/test.gpg" SHA256SUMS.sig changed 2>/dev/null; then
    echo 'Accepted changed checksums' >&2
    exit 1
  fi
  sha256sum -c SHA256SUMS
  if [[ $revision == 2 ]]; then
    previous=$(dpkg-query -W -f='${Version}' tuturuuu-nightly)
    dpkg --compare-versions "$expected" gt "$previous"
    if sha256sum -c "$work/repo-1/SHA256SUMS" --status; then
      echo 'Previous checksum accepted a different package' >&2
      exit 1
    fi
  fi
  cat SHA256SUMS
  apt-ftparchive packages . > Packages
  apt-ftparchive release . > "$work/Release"
  gpg --batch --digest-algo SHA512 --clearsign -o InRelease "$work/Release"
  gpgv --keyring "$work/test.gpg" InRelease
  echo "deb [arch=amd64 signed-by=$work/test.gpg] file:$repo ./" > "$work/test.list"
  mkdir "$work/lists-$revision"
  options=(-o "Dir::Etc::sourcelist=$work/test.list" -o Dir::Etc::sourceparts=-
    -o "Dir::State::lists=$work/lists-$revision" -o Acquire::Languages=none)
  sudo apt-get "${options[@]}" update --error-on=any
  sudo apt-get "${options[@]}" install --no-install-recommends -y "tuturuuu-nightly=$expected"
  [[ $(dpkg-query -W -f='${Version}' tuturuuu-nightly) == "$expected" ]]
  [[ $(cat /opt/tuturuuu-nightly/package-version) == "$expected" ]]
  cmp "$bundle/resources/lumen/lumen" /opt/tuturuuu-nightly/resources/lumen/lumen
  cmp "$bundle/resources/app.asar" /opt/tuturuuu-nightly/resources/app.asar
  [[ $(readlink "$policy") == /usr/share/tuturuuu-nightly/apparmor.profile ]]
  cmp "$tools/apparmor.profile" "$policy"
  sudo grep -q '^tuturuuu-nightly ' "$profiles"
  echo "Installed $expected with application-specific namespace policy"
  timeout 180s node "$tools/service.mjs" "$work/profile" "$manifest" "$revision"
  timeout 100s xvfb-run -a dbus-run-session -- bash "$tools/window.sh" "$work/profile"
done
sudo dpkg --remove tuturuuu-nightly
[[ ! -e /opt/tuturuuu-nightly/tuturuuu && ! -e $policy && ! -L $policy ]]
[[ ! -e /usr/share/tuturuuu-nightly/apparmor.profile ]]
if sudo grep -q '^tuturuuu-nightly ' "$profiles"; then
  exit 1
else
  [[ $? == 1 ]]
fi
test -s "$work/profile/data/lumen.db"
echo 'Linux installation, restart, package upgrade and policy removal verified'
