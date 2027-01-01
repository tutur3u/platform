# shellcheck shell=bash
# Sourced only after the archive, test target and simulator bundle agree.
# End a command and everything it started after a number of seconds (exit 142).
# The job's own limit would also end the steps that keep the log.
# Output passes through a pipe of its own, so a process left behind by a
# finished command cannot keep the reader of this script waiting. Only whole
# lines are passed on, so a machine line never splits one of the command.
limited() {
  perl -e '
    use IO::Select;
    use POSIX ":sys_wait_h";
    $| = 1;
    my $seconds = shift;
    pipe my $in, my $out or exit 71;
    my $child = fork;
    exit 71 unless defined $child;
    if (!$child) {
      setpgrp;
      open STDOUT, ">&", $out;
      open STDERR, ">&", $out;
      close $in;
      close $out;
      exec @ARGV;
      exit 127;
    }
    close $out;

    # A second process measures the machine, so a slow answer never delays the
    # limit. Its own pipe closes with this process, which ends it as well.
    pipe my $facts, my $measured or exit 71;
    my $monitor = fork;
    if (defined $monitor && !$monitor) {
      close $in;
      close $facts;
      open STDOUT, ">", "/dev/null";
      open STDERR, ">", "/dev/null";
      while (sleep 30) {
        my ($load) = `sysctl -n vm.loadavg` =~ /([0-9]+[.,][0-9]+)/;
        my ($free) = `memory_pressure -Q` =~ /([0-9]+)%/;
        my ($busy, $name) = `ps -Aceo pcpu=,comm= -r` =~ /^ *([0-9]+)[0-9.,]* +([A-Za-z0-9._-]{1,40})/;
        next unless defined $load && defined $free;
        ($busy, $name) = (0, "other") unless defined $name;
        syswrite $measured, "EASY launch machine: load $load, memory free $free%, busiest $name $busy%\n";
      }
      exit 0;
    }
    close $measured;

    my $reader = IO::Select->new($in, $facts);
    my ($open, $line, $status, $late) = (1, "");
    my $end = time + $seconds;
    while (1) {
      select undef, undef, undef, 0.2 unless $reader->count;
      for my $ready ($reader->can_read(0.2)) {
        my $size = sysread $ready, my $text, 65536;
        if (!$size) {
          $reader->remove($ready);
          $open = 0 if $ready == $in;
        } elsif ($ready == $facts) {
          print $text;
        } else {
          $line .= $text;
          print $1 if $line =~ s/\A(.*\n)//s;
        }
      }
      if (!defined $status && waitpid($child, WNOHANG) == $child) {
        $status = $?;
        $end = time + 3 unless $late;
      }
      last if defined $status && !$open;
      next if time < $end;
      last if defined $status && !$late;
      last if $late && $late == 2;
      $late++;
      kill $late == 1 ? "TERM" : "KILL", -$child;
      $end = time + 5;
    }
    print "$line\n" if length $line;
    print "EASY launch output left open\n" if $open && !$late;
    # The command may have ended while another process of its group ignores TERM.
    kill "KILL", -$child if $late;
    if ($monitor) { kill "KILL", $monitor; waitpid $monitor, 0 }
    exit 142 if $late;
    exit($status & 127 ? 128 + ($status & 127) : $status >> 8);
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
    /^objc\[[0-9]+\]: |^EASY launch machine: / { next }
    /Test [Cc]ase .* (passed|failed)|[Ee]rror:|[Ff]atal |[Cc]rash([^a-z]|ed|$)|[Ss]ignal [0-9]+|[Ee]xited unexpectedly|[Aa]ssertion failed|EXC_[A-Z]+|SIG[A-Z]+|[Tt]erminated due to|[Kk]illed by/ { other++ }
    END { exit other > 0 }
  ' "$1"
}

initial_launch_timeout() {
  # Require one specific issue at the first app.launch(), never the relaunch.
  awk '
    /^EASY launch machine: / { next }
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
