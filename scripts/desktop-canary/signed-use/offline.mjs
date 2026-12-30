// When a result may say "without a network". Only facts come in here, so the
// tests can make them up.

/**
 * The network comes back by itself after this, or no result could leave. A
 * check that needs it off no longer says so: GitHub can cancel the job of a Mac
 * that is silent for this long, although every step of it passed.
 */
export const OFF_SECONDS = 270;
/** What is found later than this doesn't count: the way back is too near. */
export const LAST_SECONDS = OFF_SECONDS - 30;

/**
 * What waits for it, as `sh -c`. It writes the file "$0" once it waits, and
 * "$0-over" ends the waiting early. It ends the app first, until nothing of it
 * is found. After 10 tries the network comes back anyway.
 *
 * `endApp` ends the app and succeeds as long as it found one. It has no
 * default: the real one is only in `mac.mjs`, which loads on a hosted Mac only.
 */
export const wayBack = ({ endApp, enable, seconds = OFF_SECONDS }) =>
  [
    'rm -f "$0-over"; : > "$0"; n=0',
    `while [ $n -lt ${seconds} ] && [ ! -e "$0-over" ]; do n=$((n+1)); sleep 1; done`,
    'n=0',
    `while [ $n -lt 10 ] && ${endApp}; do n=$((n+1)); sleep 1; done`,
    `for one; do ${enable} "$one" on; done`,
  ].join('; ');

/** One that macOS keeps for a tunnel of its own, for that tunnel only (I). */
const OWN = /^default\s+fe80::%(utun\d+)\s+[A-Za-z]*I[A-Za-z]*\s+\1(?:\s|$)/u;

/** The ways out in what `netstat -rn` says for IPv4 and for IPv6. */
export function waysOut({ inet, inet6 }) {
  const ways = (table) =>
    table.split('\n').filter((line) => /^default(?:\s|$)/u.test(line));
  return [...ways(inet), ...ways(inet6).filter((line) => !OWN.test(line))];
}

/** Without its heading a table was not read, and says nothing. */
const isRead = (table) => /^Destination\s+Gateway\s+Flags\s/mu.test(table);

/**
 * `off`, `on`, `late` or `unclear`. Three things that don't depend on each
 * other have to agree: the routes, what macOS tells apps about the way out
 * (`path`), and one request. The request alone also fails when a look-up is
 * slow, and the routes alone can't tell where a tunnel leads.
 */
export function judgeOff({ seconds, tables, path, isReached }) {
  if (!(seconds >= 0 && seconds < LAST_SECONDS)) return 'late';
  if (isReached || path === 'satisfied') return 'on';
  const isClear =
    path === 'unsatisfied' &&
    isRead(tables.inet) &&
    isRead(tables.inet6) &&
    waysOut(tables).length === 0;
  return isClear ? 'off' : 'unclear';
}
