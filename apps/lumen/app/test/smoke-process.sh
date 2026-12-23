# Process identity and lifecycle helpers for test/smoke.sh.

# ---------------------------------------------------------------- identity of the apps this script starts
# A process id alone says nothing: it can be reused by another process, even one with the same
# command line. Every app start therefore gets a random run id that rides on the app's own command
# line (an `--env-file` option naming a file in the private scratch folder), so the process table
# itself says which run a process belongs to. The start also records its own process id and start
# time, before it becomes the app. Before this script signals a process on behalf of an earlier
# run, all three must agree: the recorded process id, the recorded start time and the run id. The
# run id alone only serves to report a process: one that was not recorded is never signalled.
# A session token is the run's own only when the run
# kept its data in its private scratch folder ("-"): it goes with that folder. A token in any
# other data folder is never removed, because nothing proves which app wrote it: another instance
# can replace the file at any moment, and a fingerprint of the file says only which file was seen.
# What cannot be proven is neither signalled nor removed: it is reported as NOT CLEANED, its
# scratch record is kept, and the run is INCOMPLETE.
NOTCLEANED_REASONS=()
not_cleaned() { # reason
  echo "NOT CLEANED: $1"
  NOTCLEANED_REASONS+=("$1")
}
random_id() { perl -e 'open(my $f, "<", "/dev/urandom") or die "urandom: $!"; read($f, my $b, 16) == 16 or die "short read"; print unpack("H*", $b)'; }
run_marker() { printf 'run.%s.env' "$1"; }
valid_run_id() { case $1 in '' | *[!0-9a-f]*) return 1 ;; esac; [ "${#1}" -eq 32 ]; }
# Every process: id, start time, command line. Fails when ps is missing, denied or prints nothing.
process_table() {
  local table
  table=$(ps -A -ww -o pid=,lstart=,command= 2>/dev/null) || return 1
  [ -n "$table" ] || return 1
  printf '%s\n' "$table"
}
# Process ids in a process table (text) whose command line carries run id $2 and runs the app.
# The command line starts at the seventh field of a table line (id, five fields of start time).
# The run marker must be an argument of its own, `--env-file=<path>/run.<id>.env`, and the app
# two arguments, `src/cli.ts` then `start`: text that merely contains them does not count.
table_pids_for_run() { # table run-id
  printf '%s\n' "$1" | awk -v id="$2" '
    { m = 0; c = 0
      for (i = 7; i <= NF; i++) {
        if ($i ~ ("^--env-file=.*/run\\." id "\\.env$")) m = 1
        if ($i == "src/cli.ts" && $(i + 1) == "start") c = 1
      }
      if (m && c) print $1 }'
}
table_lstart_of() { # table pid
  printf '%s\n' "$1" | awk -v pid="$2" '$1 == pid { print $2, $3, $4, $5, $6; exit }'
}
# Looks one process up afresh and prints what it is now: `ours` (it carries the run id as an
# argument, runs the app, and started at the time $3), `other` (a different process has this id),
# `gone` (no such process), or `unknown` (ps failed or said nothing for a process that exists). A
# failed lookup is never `gone`.
identity_now() { # pid run-id start-time
  local line verdict
  kill -0 "$1" 2>/dev/null || { echo gone; return 0; }
  line=$(ps -ww -o lstart=,command= -p "$1" 2>/dev/null) || { echo unknown; return 0; }
  [ -n "$line" ] || { echo unknown; return 0; }
  verdict=$(printf '%s\n' "$line" | awk -v id="$2" -v start="$3" '
    { m = 0; c = 0
      for (i = 6; i <= NF; i++) {
        if ($i ~ ("^--env-file=.*/run\\." id "\\.env$")) m = 1
        if ($i == "src/cli.ts" && $(i + 1) == "start") c = 1
      }
      print (m && c && $1 " " $2 " " $3 " " $4 " " $5 == start) ? "ours" : "other" }')
  echo "${verdict:-unknown}"
}
# Stops a process of the run, never by name or pattern. Its identity is looked up again right
# before each signal, the TERM and the KILL. Returns 0 when it is gone afterwards (or was never
# this run's), 1 when it is ours and would not stop, 2 when its identity could not be established,
# in which case nothing was signalled. What remains is the instant between the last lookup and
# the signal: a process id reused in that instant would receive it.
terminate_run() { # pid run-id start-time
  local pid=$1 id=$2 start=$3 i=0 verdict
  verdict=$(identity_now "$pid" "$id" "$start")
  case $verdict in ours) ;; gone | other) return 0 ;; *) return 2 ;; esac
  kill -TERM "$pid" 2>/dev/null || true
  while [ "$i" -lt 50 ] && kill -0 "$pid" 2>/dev/null; do
    sleep 0.1
    i=$((i + 1))
  done
  verdict=$(identity_now "$pid" "$id" "$start")
  case $verdict in
    ours) kill -KILL "$pid" 2>/dev/null || true; sleep 0.2 ;;
    gone | other) return 0 ;;
    *) return 2 ;;
  esac
  verdict=$(identity_now "$pid" "$id" "$start")
  case $verdict in gone | other) return 0 ;; ours) return 1 ;; *) return 2 ;; esac
}
# Lets a log reader still waiting on a pipe of the run finish, without signalling anything: an
# open for writing meets the waiting reader, and the close that follows gives it the end of its
# input. Succeeds once an open finds no reader left on the pipe; fails when one stays.
release_fifo() { # fifo
  perl -MFcntl -MPOSIX=ENXIO -e '
    my $fifo = $ARGV[0];
    lstat($fifo) && -p _ && -O _ or exit 0;
    for (1 .. 30) {
      sysopen(my $writer, $fifo, O_WRONLY | O_NONBLOCK) or exit($! == ENXIO ? 0 : 1);
      close($writer);
      select(undef, undef, undef, 0.1);
    }
    exit 1;' "$1"
}
# Stops what an earlier run started, as far as that can be proven, and lets any log reader of the
# run finish; a session token outside the run's scratch folder is left and reported. Succeeds when nothing of the run is left; sets
# REAP_REASON, and fails, when anything is unresolved, so that the record of the run is kept.
REAP_REASON=""
reap_run() { # scratch-folder
  local fifo
  reap_app "$1" || return 1
  for fifo in "$1"/*.fifo; do
    [ -e "$fifo" ] || continue
    release_fifo "$fifo" ||
      { REAP_REASON="a log reader of the run in $1 still has its pipe open"; return 1; }
  done
}
reap_app() { # scratch-folder
  local dir=$1 id app start data table pid rc unrecorded="" record held profile content chrome_pid own
  REAP_REASON=""
  # A Chrome of the run that was not seen to exit after its KILL left a record naming its profile,
  # a folder with a random name that only that Chrome carries on its command line. Nothing is
  # signalled on that proof: while any process carries the profile, the record stays. The profile
  # is compared as the record spells it, which is how Chrome was given it: the same folder reached
  # through another spelling (/tmp and /private/tmp) would not match. The comparison takes it from
  # the environment, as awk -v would read a backslash in it as an escape. A record is used only as
  # ui-check writes it, exactly two whole lines: a process id, then the profile the record is named
  # after, inside this scratch folder (the folder's path before that may be another spelling of the
  # same place). Any other record, cut short or naming another folder, cannot show which profile
  # to look for, so it is kept and reported.
  for record in "$dir"/chrome-*.unconfirmed; do
    [ -f "$record" ] || continue
    content=$(cat -- "$record" 2>/dev/null && printf x) || content=""
    content=${content%x}
    chrome_pid=${content%%$'\n'*}
    profile=${content#*$'\n'}
    profile=${profile%$'\n'}
    own="/${dir##*/}/${record##*/}"
    own=${own%.unconfirmed}
    case $chrome_pid in '' | *[!0-9]*) chrome_pid="" ;; esac
    case $profile in /*"$own") ;; *) profile="" ;; esac
    case $profile in *$'\n'*) profile="" ;; esac
    [ -n "$chrome_pid" ] && [ -n "$profile" ] && [ "$content" = "$chrome_pid"$'\n'"$profile"$'\n' ] ||
      { REAP_REASON="the Chrome record $record is not two lines naming its own profile, so the profile it was kept for cannot be checked"; return 1; }
    table=$(process_table) ||
      { REAP_REASON="the process table cannot be read (ps is denied or missing), so a Chrome of the run in $dir cannot be shown to be gone"; return 1; }
    held=$(printf '%s\n' "$table" | PROFILE_ARG="--user-data-dir=$profile" awk '
      { for (i = 7; i <= NF; i++) if ($i == ENVIRON["PROFILE_ARG"]) { print $1; exit } }')
    if [ -n "$held" ]; then
      REAP_REASON="Chrome process $held of the run in $dir is still running"
      return 1
    fi
  done
  id=$(cat "$dir/run-id" 2>/dev/null || true)
  app=$(cat "$dir/app.pid" 2>/dev/null || true)
  if [ -z "$id" ]; then
    [ ! -e "$dir/app.intent" ] && [ ! -e "$dir/app.pid" ] && return 0 # no app was started
    REAP_REASON="the record in $dir has no run id, so an app it names cannot be told from another process"
    return 1
  fi
  if ! valid_run_id "$id"; then
    REAP_REASON="the run id in $dir is not valid"
    return 1
  fi
  [ -e "$dir/app.intent" ] || [ -e "$dir/app.pid" ] || return 0
  table=$(process_table) ||
    { REAP_REASON="the process table cannot be read (ps is denied or missing), so no process of the run in $dir can be identified"; return 1; }
  start=$(cat "$dir/app.start" 2>/dev/null || true)
  # Of the processes that carry the run id, only the one whose process id and start time the run
  # recorded is stopped. Any other is reported with its number and left running. A recorded
  # process id that carries another run id was reused by something else and is left alone.
  for pid in $(table_pids_for_run "$table" "$id"); do
    if [ "$pid" != "$app" ] || [ -z "$start" ]; then
      unrecorded="${unrecorded:+$unrecorded, }$pid"
      continue
    fi
    if [ "$(table_lstart_of "$table" "$pid")" != "$start" ]; then
      REAP_REASON="process $pid carries the run id of $dir but not its recorded start time"
      return 1
    fi
    rc=0
    terminate_run "$pid" "$id" "$start" || rc=$?
    case $rc in
      0) ;;
      1) REAP_REASON="process $pid of the run in $dir would not stop"; return 1 ;;
      *) REAP_REASON="the identity of process $pid of the run in $dir could not be established, so it was not signalled"; return 1 ;;
    esac
  done
  if [ -n "$unrecorded" ]; then
    REAP_REASON="process $unrecorded carries the run id of $dir, but its process id and start time were not both recorded, so it was not signalled"
    return 1
  fi
  data=$(cat "$dir/data-dir" 2>/dev/null || true)
  # A token inside the run's own scratch folder goes with the folder. One in any other data folder
  # is never removed: it is left where it is and reported.
  case $data in "$dir"/*) data="" ;; esac
  if [ -n "$data" ] && { [ -e "$data/session-token" ] || [ -L "$data/session-token" ]; }; then
    REAP_REASON="token left in $data/session-token because it is not proven to be the token of the run in $dir (its data folder is not inside that run's scratch folder)"
    return 1
  fi
  return 0
}
# Becomes the app: records its own process id and start time in the scratch folder, then runs the
# command in its own place, which keeps both. So the app never runs before its record was tried.
# When the process id cannot be written the app does not start; a start time that cannot be read
# stays empty, and the app is then never signalled for a later run.
RECORD_THEN_RUN='
  echo "$$" >"$1/app.pid" || exit 1
  ps -ww -o lstart= -p "$$" 2>/dev/null | awk "{ print \$1, \$2, \$3, \$4, \$5 }" >"$1/app.start"
  shift
  exec "$@"'
# Runs beside the app: when the runner is gone without having run its exit trap (SIGKILL), reaps
# the run, and removes the scratch folder only when that fully succeeded: while anything is
# unresolved the record stays, for the next run's sweep to report (the watchdog's own output goes
# nowhere). Ends quietly when the app ends first or the runner stops it.
watchdog() { # runner-pid app-pid scratch-folder
  local runner=$1 app=$2 scratch=$3
  while kill -0 "$runner" 2>/dev/null; do
    kill -0 "$app" 2>/dev/null || return 0
    sleep 0.2
  done
  case $scratch in */lumen-smoke-scratch.*) ;; *) return 0 ;; esac
  if reap_run "$scratch"; then rm -rf -- "$scratch"; fi
}
# Removes scratch folders of earlier runs (ours, not links) whose owner is gone, after reaping the
# app each one started.
sweep_scratch() {
  local dir owner
  for dir in "$SCRATCH_ROOT"/lumen-smoke-scratch.*; do
    [ -d "$dir" ] && [ ! -L "$dir" ] && [ -O "$dir" ] || continue
    owner=$(cat "$dir/owner" 2>/dev/null || true)
    case $owner in '' | *[!0-9]*) continue ;; esac
    ! kill -0 "$owner" 2>/dev/null || continue
    if reap_run "$dir"; then
      rm -rf "$dir"
      echo "removed stale scratch folder $dir (process $owner is gone)"
    else
      not_cleaned "$REAP_REASON (scratch folder $dir kept; remove it by hand once nothing of that run is running)"
    fi
  done
}

# The app's resident memory in MiB, or failure when ps is unavailable, denied or gives no number.
rss_mib() { # pid
  local kb
  kb=$(ps -o rss= -p "$1" 2>/dev/null | tr -d ' ') || return 1
  case $kb in '' | *[!0-9]*) return 1 ;; esac
  echo $((kb / 1024))
}


stop_app() { # returns the app's exit status; only ever signals our own child
  [ -n "$APP_PID" ] || return 0
  local pid=$APP_PID rc=0 i=0
  # The runner is stopping the app itself, so the watchdog is no longer needed.
  if [ -n "$WATCHDOG_PID" ]; then
    kill "$WATCHDOG_PID" 2>/dev/null || true
    wait "$WATCHDOG_PID" 2>/dev/null || true
    WATCHDOG_PID=""
  fi
  kill -TERM "$pid" 2>/dev/null || true
  while kill -0 "$pid" 2>/dev/null; do
    i=$((i + 1))
    if [ "$i" -gt 100 ]; then
      echo "  app $pid ignored SIGTERM for 10 s; sending SIGKILL" >&2
      kill -KILL "$pid" 2>/dev/null || true
      break
    fi
    sleep 0.1
  done
  wait "$pid" || rc=$?
  APP_PID=""
  # The app is reaped, so it is gone: its record no longer names anything a later sweep must stop.
  # A scratch folder kept for another leftover then carries only that leftover.
  [ -z "$SCRATCH" ] || rm -f -- "$SCRATCH/app.intent" "$SCRATCH/app.pid" "$SCRATCH/app.start"
  [ -z "$FILTER_PID" ] || wait "$FILTER_PID" || true
  FILTER_PID=""
  return "$rc"
}

# Copies the app's output line by line: as is to the private scratch file, and
# with any token in a link replaced to the log in $OUT. A line reaches the log
# only after it has been filtered.
FILTER='
  open(my $raw, ">>", $ARGV[0]) or die "raw: $!";
  open(my $log, ">>", $ARGV[1]) or die "log: $!";
  $raw->autoflush(1);
  $log->autoflush(1);
  while (my $line = <STDIN>) {
    print $raw $line;
    $line =~ s/(token=)[^\s&#]+/${1}<redacted>/gi;
    print $log $line;
  }'

app_gone() { # message ; the log in $OUT is already filtered
  cat "$1" >&2
  die "$2"
}

start_app() { # log-name ; sets APP_PID, BASE, RAW_LOG, TOKEN_FILE
  local log="$OUT/$1.log" fifo="$SCRATCH/$1.fifo" t0 port="" i=0 token
  RAW_LOG="$SCRATCH/$1.raw"
  t0=$(now_ms)
  : >"$log"
  mkfifo "$fifo"
  perl -e "$FILTER" "$RAW_LOG" "$log" <"$fifo" &
  FILTER_PID=$!
  keychain_off_env
  # The identity of this start is recorded before the app exists: the run id, where its data
  # goes, and an intent to start an app. The process that becomes the app adds its process id and
  # start time itself, so a runner killed at any moment leaves an app that is recorded.
  RUN_ID=$(random_id)
  RUN_FILE="$SCRATCH/$(run_marker "$RUN_ID")"
  printf 'LUMEN_SMOKE_RUN=%s\n' "$RUN_ID" >"$RUN_FILE"
  rm -f -- "$SCRATCH/app.pid" "$SCRATCH/app.start"
  echo "$DATA" >"$SCRATCH/data-dir"
  echo "$RUN_ID" >"$SCRATCH/run-id"
  echo "$RUN_ID" >"$SCRATCH/app.intent"
  (cd "$REPO" && exec /bin/sh -c "$RECORD_THEN_RUN" record "$SCRATCH" \
    env -i "${LUMEN_ENV[@]}" "$BUN" --env-file="$RUN_FILE" src/cli.ts start --port 0 --no-open) \
    >"$fifo" 2>&1 &
  APP_PID=$!
  watchdog "$$" "$APP_PID" "$SCRATCH" </dev/null >/dev/null 2>&1 &
  WATCHDOG_PID=$!
  # Only the port is taken from the output.
  while [ -z "$port" ]; do
    port=$(sed -nE 's#.*http://127\.0\.0\.1:([0-9]+)/.*#\1#p' "$log" | head -1)
    if [ -z "$port" ]; then
      kill -0 "$APP_PID" 2>/dev/null || { app_gone "$log" "app exited early"; return 1; }
      i=$((i + 1))
      [ "$i" -le 600 ] || { app_gone "$log" "no link after 30 s"; return 1; }
      sleep 0.05
    fi
  done
  BASE="http://127.0.0.1:$port"
  # Ready when the page answers; the page needs no token. The wait is bounded on the clock,
  # not by a count of tries: one try can itself block for its whole two-second timeout.
  local ready_ms=15000
  # Read as a decimal number and capped at an hour, so that no setting can overflow the arithmetic.
  # Leading zeros are dropped before the digits are counted: 00000001 is one millisecond.
  local ready_digits
  case ${SMOKE_READY_MS:-} in
    '' | *[!0-9]*) ;;
    *)
      ready_digits=${SMOKE_READY_MS#"${SMOKE_READY_MS%%[!0]*}"}
      case $ready_digits in
        '') ready_ms=0 ;;
        ????????*) ready_ms=3600000 ;;
        *) ready_ms=$((10#$ready_digits)); [ "$ready_ms" -le 3600000 ] || ready_ms=3600000 ;;
      esac
      ;;
  esac
  local ready_by=$(($(now_ms) + ready_ms))
  until fetch -fsS --max-time 2 "$BASE/" -o /dev/null </dev/null 2>/dev/null; do
    kill -0 "$APP_PID" 2>/dev/null || { app_gone "$log" "app exited before it was ready"; return 1; }
    [ "$(now_ms)" -lt "$ready_by" ] || { app_gone "$log" "GET / not ready after $((ready_ms / 1000)) s"; return 1; }
    sleep 0.05
  done
  token=$(cat "$DATA/session-token")
  printf 'x-lumen-token: %s\n' "$token" >"$TOKEN_FILE"
  ! token_in_file bare "$log" || { die "the token reached $log"; return 1; }
  token_in_file link "$RAW_LOG" ||
    { die "the session-token file does not match the link the app printed"; return 1; }
  READY_MS=$(($(now_ms) - t0))
  if RSS_MIB=$(rss_mib "$APP_PID"); then
    echo "  ready in ${READY_MS} ms, pid $APP_PID, $BASE, RSS ${RSS_MIB} MiB"
  else
    RSS_MIB=""
    echo "  ready in ${READY_MS} ms, pid $APP_PID, $BASE, RSS NOT CHECKED: ps is unavailable or was denied"
  fi
}
