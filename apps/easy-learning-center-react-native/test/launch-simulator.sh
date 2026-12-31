#!/usr/bin/env bash
# Run from the app directory. No simulator or Xcode required.
set -euo pipefail
source distribution/common.sh
source distribution/launch-simulator.sh
app=$PWD
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
cd "$scratch"

limited() { shift; "$@"; }
sleep() { :; }
xcrun() {
  echo "$2" >> commands
  if [[ "$scenario" == "warm-crash" && "$2" == terminate ]]; then return 3; fi
}

xcodebuild() {
  echo test >> commands
  if [[ "$scenario" == pass || ("$scenario" == retry && $attempt == 2) || ("$scenario" == hang && $attempt == 2) ]]; then
    echo "Test Case '-[EASYLaunchTests.EASYLaunchTests testReleaseLaunch]' passed (22 seconds)."
    return 0
  fi
  if [[ "$scenario" == empty ]]; then return 0; fi
  echo "objc[1]: This may cause spurious casting failures and mysterious crashes."
  echo 'EASY launch machine: load 9.12, memory free 7%, busiest ReportCrash 90%'
  case "$scenario" in
    hang|hang-twice) return 142 ;;
    hang-crash) echo 'App crashed with SIGABRT'; return 142 ;;
  esac
  local line=8
  if [[ "$scenario" == relaunch ]]; then line=54; fi
  echo "EASYLaunchTests.swift:$line: error: -[EASYLaunchTests.EASYLaunchTests testReleaseLaunch] : Failed to launch <XCUIApplicationImpl: 0x1 app at /tmp/EASYLearningCenter.app> via Xcode: Timed out while launching application via Xcode."
  echo "Test Case '-[EASYLaunchTests.EASYLaunchTests testReleaseLaunch]' failed (168.017 seconds)."
  case "$scenario" in
    crash) echo 'App crashed with SIGABRT' ;;
    killed) echo 'Process terminated with SIGKILL' ;;
    bus) echo 'SIGBUS' ;;
    assertion) echo 'EASYLaunchTests.swift:22: error: XCTAssertTrue failed' ;;
    other) return 70 ;;
    incomplete) return 65 ;;
  esac
  echo 'Executed 1 test, with 1 failure (0 unexpected) in 168 seconds'
  return 65
}

warm='bootstatus install launch terminate uninstall'
for scenario in pass retry twice crash killed bus assertion relaunch other empty incomplete warm-crash hang hang-twice hang-crash; do
  mkdir "$scenario"
  (
    cd "$scenario"
    set +e
    (set -e; check_release_launch device app id spec) > output 2>&1
    result=$?
    set -e
    expected="$warm test"
    case "$scenario" in
      pass) [[ $result == 0 ]] ;;
      retry|twice)
        expected="$warm test shutdown $warm test"
        if [[ "$scenario" == retry ]]; then [[ $result == 0 ]]; else [[ $result != 0 ]]; fi
        ;;
      hang) expected="$warm test io shutdown $warm test"; [[ $result == 0 ]] ;;
      hang-twice) expected="$warm test io shutdown $warm test io"; [[ $result != 0 ]] ;;
      hang-crash) expected="$warm test io"; [[ $result != 0 ]] ;;
      warm-crash) expected='bootstatus install launch terminate'; [[ $result != 0 ]] ;;
      *) [[ $result != 0 ]] ;;
    esac
    [[ "$(paste -sd ' ' commands)" == "$expected" ]]
    for phase in boot install start; do grep -q "EASY launch $phase:" output; done
    echo "passed $scenario"
  )
done

# The real limit: it passes a result on, ends what a command started and does
# not wait for a process that a finished command left behind.
unset -f limited
source "$app/distribution/launch-simulator.sh"
result=0; limited 20 bash -c 'exit 3' || result=$?; [[ $result == 3 ]]
begin=$SECONDS; result=0
limited 1 bash -c 'sleep 60 & sleep 60' | cat || result=$?
[[ $result == 142 && $((SECONDS - begin)) -lt 30 ]]
result=0
limited 20 bash -c 'echo first; echo second >&2; exit 4' > output || result=$?
[[ $result == 4 && "$(paste -sd ' ' output)" == 'first second' ]]
for start in '' 'set -m; '; do
  begin=$SECONDS; result=0
  limited 40 bash -c "${start}sleep 45 & echo done; exit 5" | tee output || result=$?
  [[ $result == 5 && $((SECONDS - begin)) -lt 20 ]]
  [[ "$(paste -sd ' ' output)" == 'done EASY launch output left open' ]]
done
echo "passed limit"
