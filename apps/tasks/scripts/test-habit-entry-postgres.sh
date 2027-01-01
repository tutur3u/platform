#!/usr/bin/env bash
set -euo pipefail

checks=(settle if-absent)
root=$(git rev-parse --show-toplevel)
cd "$root/apps/tasks"
node --test scripts/check-habit-vitest-report.node-test.mjs

run_contract() (
  route=$1
  tmp=$(mktemp -d "${TMPDIR:-/tmp}/habit-db.XXXXXX")
  database="$tmp/data"
  cleanup() {
    if [[ -f "$database/postmaster.pid" ]]; then
      pg_ctl -D "$database" -m fast -w stop
    fi
    rm -rf -- "$tmp"
  }
  trap cleanup EXIT

  initdb -D "$database" -A trust --no-locale --username=habit_fixture >/dev/null
  pg_ctl -D "$database" -l "$tmp/postgres.log" -o "-c listen_addresses='' -k '$tmp'" -w start
  HABIT_SETTLE_TEST_SOCKET="$tmp" node ../../node_modules/vitest/vitest.mjs run --maxWorkers=4 \
    --reporter=default --reporter=json --outputFile.json="$tmp/vitest.json" \
    "src/app/api/v1/workspaces/[wsId]/habit-trackers/[trackerId]/entries/$route/route.test.ts"
  node scripts/check-habit-vitest-report.mjs "$tmp/vitest.json"
)

for route in "${checks[@]}"; do
  run_contract "$route"
done
