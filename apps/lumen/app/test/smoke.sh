#!/usr/bin/env bash
# Fresh-clone smoke test for Lumen: install, run, use it in English and
# Vietnamese, restart, and probe the error paths. Loopback only after install.
#
#   smoke.sh <repo-root> <clean-home> <clean-lumen-home> [<out-dir>]
#
# "-" for <clean-home> or <clean-lumen-home> keeps that folder in the private scratch folder.
# The private scratch folder is made in $TMPDIR (default /tmp), whose path must have no whitespace.
#
# <clean-home> and <clean-lumen-home> must be missing or empty. Every Lumen
# command runs under `env -i` with only LUMEN_ENV, so no key or setting from the
# caller leaks in, and LUMEN_KEYCHAIN=off keeps every run away from the system
# keychain. The run stops before any data is written unless the app reports the
# key file store, the keychain off, no key set and only the offline source ready.
#
# Optional environment:
#   SMOKE_HEAVY    prefix for the install step, e.g. "ttr resources run --"
#   SMOKE_CHROME   Chrome/Chromium binary for the rendered-UI check ("none" skips it on request,
#                  and the UI step then reports SKIP; with no browser found the step is NOT CHECKED)
#   SMOKE_UI_WAIT_MS     how long to wait for Chrome's DevTools port, page and socket (default 15000)
#   SMOKE_UI_SOCKET_MS   how long to wait for the page's socket alone (default: SMOKE_UI_WAIT_MS)
#   SMOKE_UI_COMMAND_MS  how long to wait for the answer to one DevTools command (default: the same)
#   SMOKE_READY_MS       how long to wait for the started app's page to answer (default 15000,
#                  at most 3600000)
#   SMOKE_UI_KILL_WAIT_MS  how long to wait for Chrome to exit after SIGKILL (default 2000; 0 counts
#                  only an exit already seen when the KILL is sent)
#
# Needs: bash, bun, curl, perl. Exit status: 0 all steps checked and passed; 1 a step failed;
# 3 none failed but some steps are NOT CHECKED (ps denied, Chrome absent or its DevTools port
# unavailable) or leftovers are NOT CLEANED (an app or token of an earlier run that could not be
# proven to be that run's is neither signalled nor removed; a Chrome not seen to exit after
# SIGKILL keeps its profile and record): the run is INCOMPLETE and the summary lists those steps
# and leftovers by name. Only an explicit SMOKE_CHROME=none is SKIP.
#
# The app's startup output, which carries the session token, goes only to a
# private scratch folder from mktemp; the logs in <out-dir> get a copy that is
# filtered line by line before it is written. The token is read from the app's
# private session-token file. Every exit, including INT and TERM, removes the
# scratch folder unless something the run started is NOT CLEANED, and each run
# first removes scratch folders of earlier runs whose process is gone.
set -euo pipefail
# Nothing this script creates is readable by other accounts.
umask 077

if [ $# -lt 3 ]; then
  sed -n '2,/^set -euo/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//' >&2
  exit 2
fi

SCRATCH=""
OUT=""
APP_PID=""
FILTER_PID=""
WATCHDOG_PID=""
# Set when something this run started is not known to be gone: the scratch folder and its record
# then stay for the next run's sweep, which removes them once that is proven.
KEEP_SCRATCH=""
# A record of a Chrome not seen to exit keeps the scratch folder, even when the run is stopped
# (INT, TERM) after the record is written and before its step has reported it.
has_chrome_record() { # scratch-folder
  local record
  for record in "$1"/chrome-*.unconfirmed; do [ -e "$record" ] && return 0; done
  return 1
}
# Every exit path stops the app and removes the scratch folder.
cleanup() {
  stop_app >/dev/null 2>&1 || true
  # A filter whose app never started still waits on its pipe.
  [ -z "$FILTER_PID" ] || kill "$FILTER_PID" 2>/dev/null || true
  [ -z "$SCRATCH" ] || [ -n "$KEEP_SCRATCH" ] || has_chrome_record "$SCRATCH" || rm -rf -- "$SCRATCH"
  [ -z "$OUT" ] || rm -rf -- "$OUT/tmp"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

SCRATCH_ROOT=${TMPDIR:-/tmp}
SCRATCH_ROOT=${SCRATCH_ROOT%/}
# The process-table checks read a command line as words split at whitespace, so a scratch path
# with whitespace in it would split the app's run marker and hide the app from them.
case $SCRATCH_ROOT in
  *[[:space:]]*)
    echo "refusing: the scratch folder root $SCRATCH_ROOT contains whitespace; set TMPDIR to a folder whose path has none" >&2
    exit 2
    ;;
esac

SMOKE_DRIVER_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
source "$SMOKE_DRIVER_DIR/smoke-process.sh"

sweep_scratch
# Startup output and the token header live here, never in $OUT.
SCRATCH=$(mktemp -d "$SCRATCH_ROOT/lumen-smoke-scratch.XXXXXX")
echo "$$" >"$SCRATCH/owner"

REPO=$(cd "$1" && pwd)
# "-" for the home or the data folder keeps it in the private scratch folder, which every exit,
# the watchdog and the next run's sweep remove, so the app's session token goes with it.
if [ "$2" = - ]; then mkdir -m 700 "$SCRATCH/home"; set -- "$1" "$SCRATCH/home" "${@:3}"; fi
if [ "$3" = - ]; then mkdir -m 700 "$SCRATCH/data"; set -- "$1" "$2" "$SCRATCH/data" "${@:4}"; fi
mkdir -p "$2" "$3"
CLEAN_HOME=$(cd "$2" && pwd)
DATA=$(cd "$3" && pwd)
OUT=${4:-$(mktemp -d "$SCRATCH_ROOT/lumen-smoke-out.XXXXXX")}
mkdir -p "$OUT/tmp" "$OUT/shots"
OUT=$(cd "$OUT" && pwd)

for dir in "$CLEAN_HOME" "$DATA"; do
  if [ -n "$(ls -A "$dir")" ]; then
    echo "refusing: $dir is not empty" >&2
    exit 2
  fi
done

BUN=$(command -v bun) || { echo "bun is not on PATH" >&2; exit 2; }
CLEAN_PATH="$(dirname "$BUN"):/usr/bin:/bin:/usr/sbin:/sbin"
CURL_BIN=$(PATH="$CLEAN_PATH" command -v curl) || { echo "curl is not on PATH" >&2; exit 2; }
# The whole environment of every Lumen process this script starts.
LUMEN_ENV=(HOME="$CLEAN_HOME" LUMEN_HOME="$DATA" PATH="$CLEAN_PATH" TMPDIR="$OUT/tmp"
  LANG=en_US.UTF-8 LUMEN_KEYCHAIN=off)
# Refuses to launch Lumen unless LUMEN_ENV turns the keychain off.
keychain_off_env() {
  local entry count=0
  for entry in "${LUMEN_ENV[@]}"; do
    case $entry in
      LUMEN_KEYCHAIN=off) count=$((count + 1)) ;;
      LUMEN_KEYCHAIN=*) count=99 ;;
    esac
  done
  [ "$count" -eq 1 ] || { echo "refusing: LUMEN_ENV must set LUMEN_KEYCHAIN=off exactly once" >&2; exit 1; }
}
keychain_off_env
BASE=""
RAW_LOG=""
TOKEN_FILE="$SCRATCH/token-header"
PASSED=0
FAILED=0
SKIPPED=0
NOTCHECKED=0
NOTCHECKED_NAMES=()
SUMMARY="$OUT/summary.txt"
: >"$SUMMARY"

clean() {
  keychain_off_env
  env -i "${LUMEN_ENV[@]}" "$@"
}

# The only way this script runs curl. `-q` is the first argument, so curl reads no
# configuration (~/.curlrc, $CURL_HOME, $XDG_CONFIG_HOME) that could trace the token header,
# reroute connections or add headers; env -i leaves it no proxy or CURL_* variables; loopback
# only. A token goes to it as a configuration on standard input (-K -), never as an argument.
fetch() { env -i PATH="$CLEAN_PATH" LANG=C "$CURL_BIN" -q --noproxy '*' "$@"; }
# A configuration that sends the token header in the file $1, for `fetch -K -`.
token_config() { sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/^/header = "/' -e 's/$/"/' "$1"; }

# Whether the file $2 holds the session token (`bare`) or the link form of it (`link`). The token
# reaches grep in a private pattern file in the scratch folder, removed right after, and never in
# an argument list, which other accounts can read. Fails closed when there is no token to look for.
token_in_file() { # bare|link file
  local pattern="$SCRATCH/pattern" token rc=0
  token=$(cat "$DATA/session-token" 2>/dev/null) || return 2
  [ -n "$token" ] || return 2
  case $1 in
    link) printf 'token=%s\n' "$token" >"$pattern" ;;
    *) printf '%s\n' "$token" >"$pattern" ;;
  esac
  grep -qF -f "$pattern" -- "$2" || rc=$?
  rm -f -- "$pattern"
  return "$rc"
}

now_ms() { perl -MTime::HiRes=time -e 'printf "%d\n", time * 1000'; }

result() { # status name [note]
  local label=$1 line
  [ "$1" != NOTCHECKED ] || label="NOT CHECKED"
  line="$label  $2${3:+  ($3)}"
  echo "$line"
  echo "$line" >>"$SUMMARY"
  case $1 in
    PASS) PASSED=$((PASSED + 1)) ;;
    FAIL) FAILED=$((FAILED + 1)) ;;
    NOTCHECKED)
      NOTCHECKED=$((NOTCHECKED + 1))
      NOTCHECKED_NAMES+=("$2")
      ;;
    *) SKIPPED=$((SKIPPED + 1)) ;;
  esac
}

# The end of every run. Exit status: 0 when every step was checked and passed, 1 when a step
# failed, 3 when none failed but some could not be checked (the run is INCOMPLETE, not a pass).
finish() {
  echo
  echo "=============== summary"
  cat "$SUMMARY"
  echo "passed $PASSED, failed $FAILED, skipped $SKIPPED, not checked $NOTCHECKED; keychain $(cat "$OUT/tmp/keychain-mode" 2>/dev/null || echo unknown); artifacts in $OUT"
  local joined="" name
  if [ "$NOTCHECKED" -gt 0 ]; then
    for name in "${NOTCHECKED_NAMES[@]}"; do joined="${joined:+$joined; }$name"; done
    echo "NOT CHECKED ($NOTCHECKED): $joined"
  fi
  local not_cleaned_count=${#NOTCLEANED_REASONS[@]}
  if [ "$not_cleaned_count" -gt 0 ]; then
    joined=""
    for name in "${NOTCLEANED_REASONS[@]}"; do joined="${joined:+$joined; }$name"; done
    echo "NOT CLEANED ($not_cleaned_count): $joined"
    echo "NOT CLEANED ($not_cleaned_count): $joined" >>"$SUMMARY"
  fi
  if [ "$FAILED" -gt 0 ]; then
    echo "result: FAIL"
    return 1
  elif [ "$NOTCHECKED" -gt 0 ] || [ "$not_cleaned_count" -gt 0 ]; then
    echo "result: INCOMPLETE (exit status 3): steps listed as NOT CHECKED did not run, or leftovers listed as NOT CLEANED were not removed; this is not a pass"
    return 3
  fi
  echo "result: PASS"
}


die() { echo "  assert failed: $*" >&2; return 1; }

# Runs a check in a subshell that keeps errexit, and records the outcome.
step() { # name command...
  local name=$1 rc t0
  shift
  echo
  echo "== $name"
  t0=$(now_ms)
  set +e
  (set -euo pipefail; "$@")
  rc=$?
  set -e
  if [ "$rc" -eq 0 ]; then
    result PASS "$name" "$(($(now_ms) - t0)) ms"
  elif [ "$rc" -eq 77 ]; then
    result SKIP "$name"
  elif [ "$rc" -eq 78 ]; then
    result NOTCHECKED "$name" "$(cat "$OUT/tmp/notchecked-reason" 2>/dev/null || echo 'the step could not run')"
  else
    result FAIL "$name" "exit $rc"
  fi
  # A step can leave something it could not show to be gone; its record keeps the scratch folder.
  if [ -s "$OUT/tmp/notcleaned-reason" ]; then
    not_cleaned "$(cat "$OUT/tmp/notcleaned-reason")"
    rm -f -- "$OUT/tmp/notcleaned-reason"
    KEEP_SCRATCH=1
  fi
}

# http METHOD PATH [BODY] [AUTH: good|none|wrong] [CONTENT-TYPE]
# Prints the status; the body lands in $OUT/tmp/body, headers in $OUT/tmp/headers.
http() {
  local method=$1 path=$2 body=${3-} auth=${4:-good} type=${5:-application/json}
  set -- -sS --max-time 30 -X "$method" -o "$OUT/tmp/body" \
    -D "$OUT/tmp/headers" -w '%{http_code}'
  case $auth in
    good) set -- "$@" -K - ;;
    wrong) set -- "$@" -H 'x-lumen-token: not-the-token' ;;
  esac
  if [ -n "$body" ]; then
    set -- "$@" -H "content-type: $type" --data-binary "$body"
  fi
  if [ "$auth" = good ]; then
    token_config "$TOKEN_FILE" | fetch "$@" "$BASE$path"
  else
    fetch "$@" "$BASE$path" </dev/null
  fi
}

expect() { # status METHOD PATH [BODY] [AUTH]
  local want=$1 got
  shift
  got=$(http "$@")
  [ "$got" = "$want" ] || die "$1 $2 -> $got (wanted $want): $(head -c 300 "$OUT/tmp/body")"
}

# js 'javascript' : `d` is the last response body as JSON; `fs`, `env` available.
js() {
  BODY="$OUT/tmp/body" "$BUN" -e "
    const fs = require('fs'); const env = process.env;
    const d = JSON.parse(fs.readFileSync(env.BODY, 'utf8'));
    const check = (ok, what) => { if (!ok) { console.error('  assert failed: ' + what); process.exit(1); } };
    $1"
}

# ---------------------------------------------------------------- 1. install
install_step() {
  command -v git >/dev/null && git -C "$REPO" log -1 --format='  head %H %s' 2>/dev/null || true
  [ ! -e "$REPO/node_modules" ] || echo "  note: node_modules already present (not a fresh clone)"
  local t0 rc=0
  t0=$(now_ms)
  keychain_off_env
  # SMOKE_HEAVY is split into words on purpose.
  # shellcheck disable=SC2086
  (cd "$REPO" && ${SMOKE_HEAVY:-} env -i "${LUMEN_ENV[@]}" ./install.sh --no-start) \
    >"$OUT/install.log" 2>&1 || rc=$?
  sed 's/^/  | /' "$OUT/install.log"
  echo "  install took $(($(now_ms) - t0)) ms (includes any queue wait)"
  echo "  warning lines: $(grep -Eic 'warn|deprecat|error' "$OUT/install.log" || true)"
  [ "$rc" -eq 0 ] || die "install.sh exited $rc"
  [ -f "$DATA/lumen.db" ] || die "no database at $DATA/lumen.db"
  echo "  modes: $(ls -ld "$DATA" | cut -c1-10) data dir, $(ls -l "$DATA/lumen.db" | cut -c1-10) database"
  [ "$(ls -l "$DATA/lumen.db" | cut -c1-10)" = "-rw-------" ] || die "database is not private"
  [ ! -e "$CLEAN_HOME/.lumen" ] || die "LUMEN_HOME ignored: ~/.lumen was created"
  # Configure only the fresh smoke database. The OS chooses a loopback port with no listener.
  clean "$BUN" -e '
    import { Database } from "bun:sqlite";
    import { join } from "node:path";
    const socket = Bun.listen({
      hostname: "127.0.0.1", port: 0, socket: { data() {} },
    });
    const address = `http://127.0.0.1:${socket.port}/v1`;
    socket.stop();
    const db = new Database(join(process.env.LUMEN_HOME, "lumen.db"), { create: false });
    const set = db.query("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)");
    db.transaction(() => {
      for (const provider of ["ollama", "lmstudio"]) set.run(`setting.local.${provider}.baseURL`, address);
    })();
    db.close();
  '
}

# ---------------------------------------------------------------- 2. keychain off
# The app's own view: keys in the key file, keychain off, no key set, and only
# the offline sample source ready. /api/keys reports `keychain` from the app's
# LUMEN_KEYCHAIN; where the system exposes a process's environment (/proc), the
# entry is also read there. Only the name and the value `off` are ever printed.
preflight() {
  local source="launcher env + /api/keys"
  if [ -r "/proc/$APP_PID/environ" ]; then
    grep -qx 'LUMEN_KEYCHAIN=off' < <(tr '\0' '\n' <"/proc/$APP_PID/environ") ||
      die "the app's environment does not hold LUMEN_KEYCHAIN=off"
    source="/proc + /api/keys"
  fi
  expect 200 GET /api/keys
  js "check(d.store === 'file', 'key store is ' + d.store + ', not file');
      check(d.keychain === 'off', 'keychain is ' + d.keychain + ', not off');
      const set = d.keys.filter((k) => k.set).map((k) => k.name);
      check(d.keys.length > 0 && set.length === 0, 'keys set: ' + set.join(', '));
      fs.writeFileSync('$OUT/tmp/keychain-mode', d.keychain);"
  expect 200 GET /api/meta
  js "const ready = d.providers.filter((p) => p.ready).map((p) => p.id);
      check(ready.length === 1 && ready[0] === 'sample', 'ready sources: ' + ready.join(', '));"
  echo "  LUMEN_KEYCHAIN=off (source: $source); key store file; no key set; only sample ready"
}

# Runs the preflight and stops the whole run on any failure, before step 3.
gate() { # name
  local rc
  echo
  echo "== $1"
  set +e
  (set -euo pipefail; preflight)
  rc=$?
  set -e
  if [ "$rc" -eq 0 ]; then
    result PASS "$1" "keychain $(cat "$OUT/tmp/keychain-mode")"
  else
    result FAIL "$1" "exit $rc"
    echo "preflight failed: stopping before any data is written" >&2
    exit 1
  fi
}

# ---------------------------------------------------------------- 3. page + token
page_step() {
  expect 200 GET / "" none
  grep -qi '^content-type: text/html' "$OUT/tmp/headers" || die "GET / is not HTML"
  grep -q '<title>Lumen</title>' "$OUT/tmp/body" || die "title missing"
  grep -o '<html[^>]*>' "$OUT/tmp/body" | sed 's/^/  served markup: /'
  ! token_in_file bare "$OUT/tmp/body" || die "token embedded in page"
  token_in_file link "$RAW_LOG" || die "session-token file differs from the printed link"
  [ "$(ls -l "$DATA/session-token" | cut -c1-10)" = "-rw-------" ] || die "session-token not private"
  expect 200 GET /assets/app.js "" none
  expect 200 GET /assets/app.css "" none
  expect 200 GET /api/meta
  js "check(d.providers.some(p => p.id === 'sample' && p.ready), 'sample provider ready');
      console.log('  meta: version ' + d.version + ', providers ' + d.providers.map(p => p.id + (p.ready ? '' : '(not ready)')).join(', '));"
}

# ---------------------------------------------------------------- 4. collection + record
create_step() { # lang
  local lang=$1 name l_title l_note l_price
  if [ "$lang" = vi ]; then
    name="Sách tiếng Việt" l_title="Tên sách" l_note="Ghi chú" l_price="Giá"
  else
    name="Books" l_title="Title" l_note="Note" l_price="Price"
  fi
  # Keys follow the UI's fieldKey(): ASCII slug of the label plus position.
  expect 200 POST /api/collections "{\"name\":\"$name\",\"fields\":[
    {\"key\":\"title_1\",\"label\":\"$l_title\",\"type\":\"text\"},
    {\"key\":\"note_2\",\"label\":\"$l_note\",\"type\":\"longtext\"},
    {\"key\":\"price_3\",\"label\":\"$l_price\",\"type\":\"number\"}]}"
  js "fs.writeFileSync('$OUT/tmp/id-$lang', d.id);
      fs.writeFileSync('$OUT/tmp/expect-$lang.json', JSON.stringify({ name: d.name, labels: d.fields.map(f => f.label) }));
      check(d.name === '$name', 'collection name round-trips');"
  local id
  id=$(cat "$OUT/tmp/id-$lang")
  expect 200 POST "/api/collections/$id/records" \
    '{"data":{"title_1":"Đường phố Đà Nẵng, \"Hội An\"","note_2":"Tiếng Việt có dấu: ắằẳẵặ ỡớợ\nDòng thứ hai","price_3":125000}}'
  js "check(d.data.title_1 === 'Đường phố Đà Nẵng, \"Hội An\"', 'Vietnamese value stored intact');"
  expect 200 GET "/api/collections/$id/records?search=$("$BUN" -e 'console.log(encodeURIComponent("Đà Nẵng"))')&limit=100"
  js "check(d.total === 1, 'exact-case Vietnamese search finds the record');"
  echo "  collection $id with 1 record"
}

# ---------------------------------------------------------------- 5. offline generation
generate_step() { # lang
  local lang=$1 id instruction
  id=$(cat "$OUT/tmp/id-$lang")
  if [ "$lang" = vi ]; then instruction="thêm vài cuốn sách"; else instruction="a few more books"; fi
  expect 200 POST "/api/collections/$id/generate" \
    "{\"provider\":\"sample\",\"model\":\"\",\"instruction\":\"$instruction\",\"count\":5,\"locale\":\"$lang\"}"
  js "check(d.records.length === 5 && d.skipped === 0, '5 created, 0 skipped');
      console.log('  sample row: ' + JSON.stringify(d.records[0].data));"
  expect 200 GET "/api/collections/$id/records?limit=100"
  js "check(d.total === 6, 'total is 6, got ' + d.total);"
  expect 200 POST "/api/collections/$id/generate/stream" \
    "{\"provider\":\"sample\",\"instruction\":\"$instruction\",\"count\":2,\"locale\":\"$lang\"}"
  grep -qi '^content-type: application/x-ndjson' "$OUT/tmp/headers"
  clean "$BUN" -e '
    const events = (await Bun.file(process.argv[1]).text()).trim().split("\n").map(JSON.parse);
    if (events.length !== 4 || events[0].type !== "started" || events[0].total !== 2
      || events[1].type !== "record" || events[2].type !== "record"
      || events[3].type !== "done" || events[3].received !== 2 || events[3].skipped !== 0) process.exit(1);
  ' "$OUT/tmp/body"
  expect 200 GET "/api/collections/$id/records?limit=100"
  js "check(d.total === 6, 'stream preview keeps total at 6');"
  # The built-in templates exercise choice, date and boolean fields too.
  for target in default-notes default-tasks default-contacts; do
    expect 200 POST "/api/collections/$target/generate" \
      "{\"provider\":\"sample\",\"instruction\":\"$instruction\",\"count\":3,\"locale\":\"$lang\"}"
    js "check(d.records.length === 3, '$target: 3 created');
        console.log('  $target: ' + JSON.stringify(d.records[0].data));"
  done
  expect 200 GET "/api/collections/default-notes/records?limit=1"
  if [ "$lang" = vi ]; then
    js "check(d.records[0].data.body.startsWith('Nội dung mẫu'), 'Vietnamese sample text');"
  else
    js "check(d.records[0].data.body.startsWith('Sample text'), 'English sample text');"
  fi
}

# ---------------------------------------------------------------- 6. export
export_step() { # lang
  local lang=$1 id
  id=$(cat "$OUT/tmp/id-$lang")
  expect 200 GET "/api/collections/$id/export?format=csv"
  grep -i '^content-type:' "$OUT/tmp/headers" | tr -d '\r' | sed 's/^/  HTTP /'
  js "
    const want = JSON.parse(fs.readFileSync('$OUT/tmp/expect-$lang.json', 'utf8'));
    fs.writeFileSync('$OUT/export-$lang.csv', d.content);
    check(d.content.charCodeAt(0) === 0xfeff, 'CSV starts with a BOM');
    const rows = []; let row = [], cell = '', quoted = false;
    const s = d.content.slice(1);
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (quoted) { if (c === '\"') { if (s[i+1] === '\"') { cell += c; i++; } else quoted = false; } else cell += c; }
      else if (c === '\"') quoted = true;
      else if (c === ',') { row.push(cell); cell = ''; }
      else if (c === '\r' && s[i+1] === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i++; }
      else cell += c;
    }
    check(JSON.stringify(rows[0]) === JSON.stringify(want.labels), 'CSV header ' + JSON.stringify(rows[0]));
    check(rows.length === 7, 'CSV has header + 6 rows, got ' + rows.length);
    const hand = rows.find(r => r[0] === 'Đường phố Đà Nẵng, \"Hội An\"');
    check(hand && hand[1] === 'Tiếng Việt có dấu: ắằẳẵặ ỡớợ\nDòng thứ hai' && hand[2] === '125000', 'CSV Vietnamese round-trip');
    console.log('  ' + d.fileName + ': header ' + rows[0].join(' | ') + ', 6 rows');"
  expect 200 GET "/api/collections/$id/export?format=json"
  js "
    const want = JSON.parse(fs.readFileSync('$OUT/tmp/expect-$lang.json', 'utf8'));
    fs.writeFileSync('$OUT/export-$lang.json', d.content);
    const j = JSON.parse(d.content);
    check(j.collection.name === want.name, 'JSON collection name');
    check(JSON.stringify(j.collection.fields.map(f => f.label)) === JSON.stringify(want.labels), 'JSON field labels');
    check(j.records.length === 6, 'JSON has 6 records');
    check(j.records.some(r => r.title_1 === 'Đường phố Đà Nẵng, \"Hội An\"' && r.price_3 === 125000), 'JSON Vietnamese round-trip');
    console.log('  ' + d.fileName + ': 6 records');"
  # The terminal commands from the README, against the same data.
  (cd "$REPO" && clean "$BUN" run lumen collections) >"$OUT/cli-collections-$lang.txt"
  grep -qF "$id" "$OUT/cli-collections-$lang.txt" || die "CLI collections misses the new collection"
  (cd "$REPO" && clean "$BUN" run lumen export "$id" --format csv --out "$OUT/cli-$lang.csv") >/dev/null
  cmp -s "$OUT/cli-$lang.csv" "$OUT/export-$lang.csv" || die "CLI CSV differs from API CSV"
  echo "  CLI export matches the API export byte for byte"
  expect 200 GET "/api/collections/default-contacts/export?format=csv"
  js "console.log('  contacts CSV first data row: ' + d.content.split('\r\n')[1]);"
}

# ---------------------------------------------------------------- 7. restart
persist_step() { # lang
  local lang=$1 id
  id=$(cat "$OUT/tmp/id-$lang")
  expect 200 GET "/api/collections/$id/records?limit=100"
  js "check(d.total === 6, '6 records after restart, got ' + d.total);
      check(d.records.some(r => r.data.title_1 === 'Đường phố Đà Nẵng, \"Hội An\"'), 'Vietnamese value after restart');"
  local got
  got=$(token_config "$SCRATCH/token-before" | fetch -sS -o /dev/null -w '%{http_code}' -K - "$BASE/api/meta")
  [ "$got" = 401 ] || die "token from before the restart still works ($got)"
  echo "  data kept; old token refused"
}

restart() { # lang
  local rc=0
  cp "$TOKEN_FILE" "$SCRATCH/token-before"
  local old_base=$BASE
  stop_app || rc=$?
  if [ "$rc" -eq 0 ]; then
    result PASS "[$1] SIGTERM stops the app cleanly"
  else
    result FAIL "[$1] SIGTERM stops the app cleanly" "exit $rc"
  fi
  if fetch -s --max-time 2 "$old_base/" -o /dev/null </dev/null; then
    result FAIL "[$1] port closed after stop"
  fi
  if start_app "app-$1-restart"; then
    result PASS "[$1] start again" "${READY_MS} ms to ready"
  else
    result FAIL "[$1] start again"
    exit 1
  fi
  gate "[$1] 7 keychain off after restart"
}

# ---------------------------------------------------------------- 8. rendered UI
find_chrome() {
  if [ -n "${SMOKE_CHROME:-}" ]; then
    [ "$SMOKE_CHROME" = none ] || echo "$SMOKE_CHROME"
    return 0
  fi
  local c
  for c in "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
    "/Applications/Chromium.app/Contents/MacOS/Chromium"; do
    if [ -x "$c" ]; then echo "$c"; return 0; fi
  done
  command -v google-chrome chromium chromium-browser 2>/dev/null | head -1 || true
}


ui_step() { # lang
  local chrome
  chrome=$(find_chrome)
  if [ -z "$chrome" ]; then
    # Only SMOKE_CHROME=none asks for this step to be left out (SKIP). A machine that simply has
    # no browser has not checked the rendered UI, and the run says so.
    if [ "${SMOKE_CHROME:-}" = none ]; then
      echo "  SMOKE_CHROME=none: the rendered UI is not checked on request"
      return 77
    fi
    echo "  NOT CHECKED: no Chrome or Chromium was found; set SMOKE_CHROME to check the rendered UI"
    echo "no Chrome or Chromium was found" >"$OUT/tmp/notchecked-reason"
    return 78
  fi
  local dataset="Books"
  [ "$1" != vi ] || dataset="Sách tiếng Việt"
  env -i HOME="$CLEAN_HOME" PATH="$CLEAN_PATH" TMPDIR="$OUT/tmp" LANG=en_US.UTF-8 \
    REPO="$REPO" OUT="$OUT" SCRATCH="$SCRATCH" UI_LANG="$1" CHROME="$chrome" BASE="$BASE" \
    TOKEN_FILE="$TOKEN_FILE" DATASET="$dataset" SMOKE_UI_WAIT_MS="${SMOKE_UI_WAIT_MS:-}" \
    SMOKE_UI_SOCKET_MS="${SMOKE_UI_SOCKET_MS:-}" SMOKE_UI_COMMAND_MS="${SMOKE_UI_COMMAND_MS:-}" SMOKE_UI_KILL_WAIT_MS="${SMOKE_UI_KILL_WAIT_MS:-}" \
    "$BUN" "$SMOKE_DRIVER_DIR/smoke-ui.mjs"
}

# ---------------------------------------------------------------- 9. error paths
show() { echo "  $1 -> HTTP $2 $(head -c 300 "$OUT/tmp/body")"; }
error_case() { # label status code METHOD PATH [BODY] [AUTH] [TYPE]
  local label=$1 want=$2 code=$3 got
  shift 3
  got=$(http "$@")
  show "$label" "$got"
  [ "$got" = "$want" ] || die "$label: status $got, wanted $want"
  js "check(d.error === '$code', '$label: code ' + d.error);"
  ! grep -Eq '(/Users/|/home/|node_modules|    at )' "$OUT/tmp/body" || die "$label leaks internals"
}
errors_step() {
  local records=/api/collections/default-notes/records gen=/api/collections/default-notes/generate
  error_case "wrong token" 401 unauthorized GET /api/collections "" wrong
  error_case "missing token" 401 unauthorized GET /api/collections "" none
  error_case "missing stream token" 401 unauthorized POST "$gen/stream" '{}' none
  error_case "invalid JSON body" 400 invalid_request POST "$records" '{not json'
  error_case "wrong content type" 415 invalid_request POST "$records" '{}' good text/plain
  error_case "empty instruction" 400 invalid_instruction POST "$gen" '{"provider":"sample","instruction":"","count":3}'
  error_case "blank instruction" 400 invalid_instruction POST "$gen" '{"provider":"sample","instruction":"   ","count":3}'
  # A head that lists OpenAI asks for its key; one that does not, refuses the id.
  local openai=unknown_provider
  expect 200 GET /api/meta
  if js "process.exit(d.providers.some((p) => p.id === 'openai') ? 0 : 1)" 2>/dev/null; then openai=key_missing; fi
  error_case "provider with no key (openai)" 400 "$openai" POST "$gen" '{"provider":"openai","instruction":"x","count":1}'
  error_case "provider that does not exist" 400 unknown_provider POST "$gen" '{"provider":"no-such-provider","instruction":"x","count":1}'
  error_case "count 51" 400 invalid_count POST "$gen" '{"provider":"sample","instruction":"x","count":51}'
  error_case "unknown collection" 404 not_found GET /api/collections/nope/records
  error_case "missing required field" 400 invalid_record POST "$records" '{"data":{}}'
  error_case "unknown export format" 400 invalid_request GET "/api/collections/default-notes/export?format=xml"
}

# ---------------------------------------------------------------- run
echo "Lumen smoke test"
echo "  repo $REPO"
echo "  bun $("$BUN" --version), $(uname -sm)"

step "1 install.sh --no-start" install_step
if [ "$FAILED" -ne 0 ]; then
  echo "install failed; nothing else can run" >&2
  exit 1
fi

echo
echo "== 2 keys in the key file"
if (cd "$REPO" && clean "$BUN" run lumen keys store file) >"$OUT/keys-store.log" 2>&1; then
  sed 's/^/  | /' "$OUT/keys-store.log"
  result PASS "2 keys store file" "LUMEN_KEYCHAIN=off"
else
  sed 's/^/  | /' "$OUT/keys-store.log" >&2
  result FAIL "2 keys store file"
  exit 1
fi

echo
echo "== 2 start"
if start_app app-first; then
  result PASS "2 start and ready" "${READY_MS} ms to ready"
  if [ -n "$RSS_MIB" ]; then
    result PASS "10 memory after startup" "RSS ${RSS_MIB} MiB"
  else
    result NOTCHECKED "10 memory after startup" "ps is unavailable or was denied"
  fi
else
  result FAIL "2 start and ready"
  exit 1
fi
gate "2 keychain off, key file, no key set, only sample ready"

for lang in en vi; do
  step "[$lang] 3 page and session token" page_step
  step "[$lang] 4 create collection and record" create_step "$lang"
  step "[$lang] 5 offline sample generation" generate_step "$lang"
  step "[$lang] 6 export CSV and JSON" export_step "$lang"
  echo
  echo "== [$lang] 7 restart"
  restart "$lang"
  step "[$lang] 7 data still there" persist_step "$lang"
  step "[$lang] 8 rendered UI strings" ui_step "$lang"
done

step "9 error paths" errors_step

echo
if RSS_END=$(rss_mib "$APP_PID"); then
  echo "RSS at end of run: ${RSS_END} MiB"
else
  result NOTCHECKED "10 memory at end of run" "ps is unavailable or was denied"
fi
# The stop is judged by the app's exit status, which needs no ps.
if stop_app; then result PASS "final stop"; else result FAIL "final stop"; fi

finish
