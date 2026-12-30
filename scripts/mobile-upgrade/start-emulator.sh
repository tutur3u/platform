#!/usr/bin/env bash
# Starts one rooted, offline Android 13 emulator on a GitHub-hosted runner.
# The google_apis image allows root; the Play Store image does not.
set -euo pipefail

image='system-images;android-33;google_apis;x86_64'
name=mobile-upgrade
log="${RUNNER_TEMP:?}/emulator.log"

echo 'KERNEL=="kvm", GROUP="kvm", MODE="0666", OPTIONS+="static_node=kvm"' |
  sudo tee /etc/udev/rules.d/99-kvm4all.rules > /dev/null
sudo udevadm control --reload-rules
sudo udevadm trigger --name-match=kvm

export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
{
  echo "$ANDROID_HOME/platform-tools"
  echo "$ANDROID_HOME/emulator"
} >> "$GITHUB_PATH"
# `yes` ends with SIGPIPE once every licence is accepted.
(yes || true) | sdkmanager --licenses > /dev/null
timeout 600 sdkmanager --install platform-tools emulator "$image" > /dev/null
# avdmanager and the emulator have different default folders on the runner.
export ANDROID_AVD_HOME="$RUNNER_TEMP/avd"
mkdir -p "$ANDROID_AVD_HOME"
echo no | avdmanager create avd --force --name "$name" --package "$image" --device pixel_6
{
  echo 'disk.dataPartition.size=8G'
  echo 'hw.keyboard=yes'
  echo 'hw.ramSize=4096'
} >> "$ANDROID_AVD_HOME/$name.avd/config.ini"

nohup emulator -avd "$name" -no-window -gpu swiftshader_indirect -no-audio \
  -no-boot-anim -no-snapshot -camera-back none -camera-front none \
  > "$log" 2>&1 &

if ! timeout 420 bash -c '
  adb wait-for-device
  until [ "$(adb shell getprop sys.boot_completed 2> /dev/null | tr -d "\r")" = 1 ]; do sleep 2; done
'; then
  tail -50 "$log"
  exit 1
fi

adb root
# The connection drops while the emulator changes to root.
timeout 60 bash -c 'until [ "$(adb shell id -u 2> /dev/null | tr -d "\r")" = 0 ]; do sleep 1; done'
adb shell '
  settings put global window_animation_scale 0
  settings put global transition_animation_scale 0
  settings put global animator_duration_scale 0
  settings put global hide_error_dialogs 1
  settings put secure show_ime_with_hard_keyboard 0
  settings put system screen_off_timeout 1800000
  cmd connectivity airplane-mode enable
  svc wifi disable
  svc data disable
  input keyevent KEYCODE_WAKEUP
  wm dismiss-keyguard
'

# Rejects everything the emulator sends, whichever process sends it, so that
# Android's own services and its name lookups stay inside as well. Only the
# runner's https port, where a test may put stand-in services, and the address
# lease of the emulated network stay open.
cat > "$RUNNER_TEMP/fence.sh" <<'DEVICE'
set -e
for command in iptables ip6tables; do
  $command -w -N upgrade_test
  $command -w -A upgrade_test -o lo -j RETURN
done
iptables -w -A upgrade_test -d 10.0.2.2 -p tcp --dport 443 -j RETURN
iptables -w -A upgrade_test -p udp --sport 68 --dport 67 -j RETURN
# Replies on the debugging connection.
iptables -w -A upgrade_test -p tcp --sport 5555 -j RETURN
for command in iptables ip6tables; do
  $command -w -A upgrade_test -j REJECT
  $command -w -I OUTPUT -j upgrade_test
done
DEVICE
adb push "$RUNNER_TEMP/fence.sh" /data/local/tmp/fence.sh > /dev/null
adb shell 'sh /data/local/tmp/fence.sh'
sleep 5
if adb shell 'ping -c 1 -W 3 8.8.8.8' > /dev/null 2>&1; then
  echo 'The emulator still has a network connection.' >&2
  exit 1
fi
adb shell 'pm query-services --brief -a android.accessibilityservice.AccessibilityService' || true
echo 'The emulator is rooted, offline and fenced.'
