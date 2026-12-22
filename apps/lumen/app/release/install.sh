#!/bin/sh
# Install the standalone Lumen executable without Bun, Git or administrator access.
# All downloads are pinned to the same tag after resolving the latest VERSION.
set -eu
umask 077
export LC_ALL=C

fail() {
  printf 'Lumen: %s\n' "$1" >&2
  exit 1
}

fetch_asset() {
  curl -q --fail --silent --show-error --location --proto '=https' --proto-redir '=https' \
    --max-redirs 5 --connect-timeout 15 --max-time 300 --max-filesize "$3" \
    --output "$2" "$1" || fail "Could not download $4."
  [ -s "$2" ] && [ "$(wc -c < "$2")" -le "$3" ] || fail "Unexpected size for $4."
}

install_lumen() {
  case "$(uname -s)-$(uname -m)" in
    Darwin-arm64) asset=lumen-darwin-arm64 ;;
    Darwin-x86_64)
      # A translated terminal reports x86_64 on an Apple silicon Mac.
      if [ "$(PATH="$PATH:/usr/sbin" sysctl -in sysctl.proc_translated 2>/dev/null || :)" = 1 ]; then
        asset=lumen-darwin-arm64
      else
        fail 'Lumen requires Apple silicon on macOS. Intel Macs are unsupported.'
      fi ;;
    Linux-x86_64|Linux-aarch64|Linux-arm64)
      case "$(getconf GNU_LIBC_VERSION 2>/dev/null || :)" in
        glibc\ *)
          case "$(uname -m)" in
            x86_64) asset=lumen-linux-x64 ;;
            *) asset=lumen-linux-arm64 ;;
          esac ;;
        *) fail 'This build requires Linux with glibc.' ;;
      esac ;;
    *) fail 'Supported platforms are macOS on Apple silicon and glibc Linux on x64 or ARM64.' ;;
  esac
  case "${HOME:-}" in /*) ;; *) fail 'Set HOME to your absolute home directory.' ;; esac
  bin="$HOME/.local/bin"
  target="$bin/lumen"
  for dir in "$HOME/.local" "$bin"; do
    [ ! -L "$dir" ] || fail 'The installation directory cannot be a symbolic link.'
    mkdir -p "$dir"
  done
  if [ -e "$target" ] || [ -L "$target" ]; then
    fail '~/.local/bin/lumen already exists. To upgrade a trusted Lumen installation, run ~/.local/bin/lumen update.'
  fi

  temp=$(mktemp -d "$bin/.lumen-install.XXXXXXXX")
  trap 'rm -rf "$temp"' EXIT
  trap 'exit 1' HUP INT TERM
  releases=https://github.com/tutur3u/platform/releases
  fetch_asset "$releases/download/lumen-latest/VERSION" "$temp/VERSION" 64 VERSION
  version=$(awk '
    NR == 1 && /^[0-9]+\.[0-9]+\.[0-9]+$/ {
      split($0, parts, /\./)
      for (i=1; i<=3; i++) if (parts[i] ~ /^0[0-9]/ || length(parts[i]) > 9) exit 1
      print; ok=1
    }
    END { if (NR != 1 || !ok) exit 1 }
  ' "$temp/VERSION") || fail 'Invalid release version.'
  release="$releases/download/lumen-v$version"
  fetch_asset "$release/SHA256SUMS" "$temp/SHA256SUMS" 65536 SHA256SUMS
  expected=$(awk -v name="$asset" '
    $2 == name {
      if (length($1) != 64 || $1 ~ /[^0-9a-f]/ || $0 != ($1 "  " name)) exit 1
      print $1; found++
    }
    END { if (found != 1) exit 1 }
  ' "$temp/SHA256SUMS") || fail 'Missing, invalid or duplicate SHA-256 checksum.'

  fetch_asset "$release/$asset" "$temp/lumen" 536870912 "$asset"
  if command -v sha256sum >/dev/null 2>&1; then
    actual=$(sha256sum < "$temp/lumen")
  elif command -v shasum >/dev/null 2>&1; then
    actual=$(shasum -a 256 < "$temp/lumen")
  else
    fail 'Install sha256sum or shasum to verify the download.'
  fi
  [ "${actual%% *}" = "$expected" ] || fail 'Download failed SHA-256 verification.'
  chmod 700 "$temp/lumen"
  probe=$(cd "$temp" && env -i HOME="$temp" PATH=/usr/bin:/bin ./lumen --version) &&
    [ "$probe" = "$version" ] || fail 'The downloaded Lumen failed its version check.'

  # Link by basename into bin so even a racing directory named lumen cannot
  # become the destination folder. The exit trap drops the temporary link.
  ln "$temp/lumen" "$bin/" ||
    fail 'Could not install Lumen. Check permissions and other installations.'
  printf 'Installed Lumen %s.\n' "$version"
  printf '%s\n' 'Start with ~/.local/bin/lumen start' 'Update with ~/.local/bin/lumen update'
}

# Keep this call last so an incomplete script cannot start the installation.
install_lumen
