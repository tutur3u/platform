# Sourced by service.sh and build-release.sh. A build stops at the first failed
# check. A run of the checks alone notes it, goes on and fails at its end.
check() {
  local name=$1
  shift
  if [[ "${INTEL_CHECKS:-}" != only ]]; then
    "$@"
    return
  fi
  if "$@"; then
    echo "CHECK $name passed"
  else
    echo "CHECK $name failed"
    echo "$name" >> "$RUNNER_TEMP/failed-checks"
  fi
}
