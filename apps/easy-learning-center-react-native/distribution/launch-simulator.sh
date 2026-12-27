# shellcheck shell=bash
# Sourced only after the archive, test target and simulator bundle agree.
timed_phase() {
  local phase="$1" start=$SECONDS status=0
  shift
  "$@" || status=$?
  echo "EASY launch $phase: $((SECONDS - start))s (exit $status)"
  return "$status"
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
  local device="$1" sim="$2" bundle_id="$3" spec="$4" attempt log
  local -a status
  for attempt in 1 2; do
    log="launch-$attempt.log"
    if [[ "$attempt" == 2 ]]; then
      timed_phase shutdown xcrun simctl shutdown "$device"
    fi
    timed_phase boot xcrun simctl bootstatus "$device" -b
    timed_phase install xcrun simctl install "$device" "$sim"
    timed_phase start xcrun simctl launch "$device" "$bundle_id"
    # A failed warm launch or an app that already exited must stop the job.
    sleep 3
    xcrun simctl terminate "$device" "$bundle_id"
    # Keep XCTest's first launch independent of any state written during warmup.
    xcrun simctl uninstall "$device" "$bundle_id"

    if xcodebuild test-without-building -xctestrun "$spec" \
      -destination "platform=iOS Simulator,id=$device" -parallel-testing-enabled NO \
      -collect-test-diagnostics never -test-timeouts-enabled YES \
      -default-test-execution-time-allowance 240 -maximum-test-execution-time-allowance 240 \
      -only-testing:EASYLaunchTests/EASYLaunchTests/testReleaseLaunch 2>&1 | tee "$log"; then
      grep -Eq 'Test [Cc]ase .*testReleaseLaunch.* passed' "$log" || fail "missing release launch result"
      return 0
    else
      status=("${PIPESTATUS[@]}")
    fi
    if [[ "$attempt" != 1 || "${status[0]}" != 65 || "${status[1]}" != 0 ]] ||
      ! initial_launch_timeout "$log"; then
      fail "release launch failed on attempt $attempt"
    fi
    echo "Initial Xcode launch timed out. Restarting the simulator once."
  done
}
