# shellcheck shell=bash
# Sourced only after the archive, test target and simulator bundle agree.
# End a command and everything it started after a number of seconds (exit 142).
# The job's own limit would also end the steps that keep the log.
limited() {
  perl -e '
    my $seconds = shift;
    my $child = fork;
    exit 71 unless defined $child;
    if (!$child) { setpgrp; exec @ARGV; exit 127 }
    $SIG{ALRM} = sub { kill "TERM", -$child; sleep 5; kill "KILL", -$child; exit 142 };
    alarm $seconds;
    waitpid $child, 0;
    exit($? & 127 ? 128 + ($? & 127) : $? >> 8);
  ' "$@"
}

# timed_phase <name> <seconds allowed> <command>
timed_phase() {
  local phase="$1" limit="$2" start=$SECONDS status=0
  shift 2
  limited "$limit" "$@" || status=$?
  echo "EASY launch $phase: $((SECONDS - start))s (exit $status)"
  return "$status"
}

run_launch_test() {
  local device="$1" spec="$2" log="$3"
  local -a status
  timed_phase test 660 xcodebuild test-without-building -xctestrun "$spec" \
    -destination "platform=iOS Simulator,id=$device" -parallel-testing-enabled NO \
    -collect-test-diagnostics never -test-timeouts-enabled YES \
    -default-test-execution-time-allowance 240 -maximum-test-execution-time-allowance 240 \
    -only-testing:EASYLaunchTests/EASYLaunchTests/testReleaseLaunch 2>&1 | tee "$log" || {
    status=("${PIPESTATUS[@]}")
    [[ "${status[1]}" == 0 ]] || return 1
    return "${status[0]}"
  }
}

# Xcode stopped answering. A result, an error or a crash in the log is no hang.
silent_hang() {
  awk '
    /^objc\[[0-9]+\]: / { next }
    /Test [Cc]ase .* (passed|failed)|[Ee]rror:|[Ff]atal |[Cc]rash([^a-z]|ed|$)|[Ss]ignal [0-9]+|[Ee]xited unexpectedly|[Aa]ssertion failed|EXC_[A-Z]+|SIG[A-Z]+|[Tt]erminated due to|[Kk]illed by/ { other++ }
    END { exit other > 0 }
  ' "$1"
}

initial_launch_timeout() {
  # Require one specific issue at the first app.launch(), never the relaunch.
  awk '
    /EASYLaunchTests\.swift:8: error: -\[EASYLaunchTests\.EASYLaunchTests testReleaseLaunch\] : Failed to launch <XCUIApplicationImpl: .*EASYLearningCenter\.app> via Xcode: Timed out while launching application via Xcode\.$/ { timeout++; next }
    /Executed 1 test, with 1 failure \(0 unexpected\)/ { summary++ }
    /Test Case .*testReleaseLaunch.* failed \(/ { failed++ }
    /Test Case .* passed|[Ee]rror:|[Ff]atal |[Cc]rash([^a-z]|ed|$)|[Ss]ignal [0-9]+|[Ee]xited unexpectedly|[Aa]ssertion failed|EXC_[A-Z]+|SIG[A-Z]+|[Tt]erminated due to|[Kk]illed by/ { other++ }
    END { exit !(timeout == 1 && summary && failed == 1 && !other) }
  ' "$1"
}

check_release_launch() {
  local device="$1" sim="$2" bundle_id="$3" spec="$4" attempt log status
  for attempt in 1 2; do
    log="launch-$attempt.log"
    if [[ "$attempt" == 2 ]]; then
      timed_phase shutdown 120 xcrun simctl shutdown "$device"
    fi
    timed_phase boot 300 xcrun simctl bootstatus "$device" -b
    timed_phase install 420 xcrun simctl install "$device" "$sim"
    timed_phase start 300 xcrun simctl launch "$device" "$bundle_id"
    # A failed warm launch or an app that already exited must stop the job.
    sleep 3
    timed_phase stop 60 xcrun simctl terminate "$device" "$bundle_id"
    # Keep XCTest's first launch independent of any state written during warmup.
    timed_phase remove 60 xcrun simctl uninstall "$device" "$bundle_id"

    status=0
    run_launch_test "$device" "$spec" "$log" || status=$?
    if [[ "$status" == 0 ]]; then
      grep -Eq 'Test [Cc]ase .*testReleaseLaunch.* passed' "$log" || fail "missing release launch result"
      return 0
    fi
    if [[ "$status" == 142 ]]; then
      # The app has no account in this check, so a picture shows no personal data.
      timed_phase picture 30 xcrun simctl io "$device" screenshot \
        "${RUNNER_TEMP:-.}/easy-launch-hang-$attempt.png" || true
      if [[ "$attempt" == 1 ]] && silent_hang "$log"; then
        echo "Xcode test stopped answering. Restarting the simulator once."
        continue
      fi
      fail "release launch hung on attempt $attempt"
    fi
    if [[ "$attempt" != 1 || "$status" != 65 ]] ||
      ! initial_launch_timeout "$log"; then
      fail "release launch failed on attempt $attempt"
    fi
    echo "Initial Xcode launch timed out. Restarting the simulator once."
  done
}
