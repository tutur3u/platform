/**
 * Starts an app anew from its place, after this one has ended.
 *
 * Electron begins this once exactly that process has ended. For a moment, macOS
 * can still count the app as running. It then answers a request to open it by
 * bringing the ended one to the front, and nothing starts. So this asks, looks
 * for a process with the program of the app's place, and asks again. What macOS
 * lists as running counts for nothing here. Every request goes through macOS,
 * which keeps one app of a kind, so two never run at once.
 *
 * It has to outlive the app, so macOS's own shell does it. Every value comes in
 * as an argument, and none becomes part of the script. It ends within a minute,
 * or ten minutes after a message that nobody answers.
 */
const SCRIPT = `
app=$1 program=$2 title=$3 body=$4 open=$5 say=$6 pause=$7
# Names and texts with accents stay readable.
export LC_ALL=en_US.UTF-8
# Only what this person runs counts.
runs() { /bin/ps -xww -o args= | /usr/bin/grep -Fxq -e "$program"; }
for try in 1 2 3 4 5 6; do
  /bin/sleep "$pause"
  if ! runs; then
    "$open" "$app" &
  fi
  for look in 1 2 3 4 5 6; do
    /bin/sleep "$pause"
    # One that ends at once has not come back.
    if runs; then
      /bin/sleep "$pause"
      /bin/sleep "$pause"
      runs && exit 0
    fi
  done
  # Without an answer by now, this request is given up.
  kill %% 2>/dev/null
done
exec "$say" -e 'on run argv' -e 'display alert (item 1 of argv) message (item 2 of argv) giving up after 600' -e 'end run' "$title" "$body"
`;

/** What stands in for macOS in a test. The pause is in seconds. */
export type Tools = { open: string; say: string; pause: string };
const MACOS: Tools = {
  open: '/usr/bin/open',
  say: '/usr/bin/osascript',
  pause: '1',
};

/** For `app.relaunch`, which runs this once the app has ended. */
export function startAgain(
  { path, program }: { path: string; program: string },
  failed: { title: string; body: string },
  { open, say, pause }: Tools = MACOS
): { execPath: string; args: string[] } {
  return {
    execPath: '/bin/sh',
    args: [
      ...['-c', SCRIPT, 'again', path, program],
      ...[failed.title, failed.body, open, say, pause],
    ],
  };
}
