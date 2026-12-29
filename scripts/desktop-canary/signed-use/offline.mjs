// When a result may say "without a network". Only facts come in here, so the
// tests can make them up.

/** The network comes back by itself after this, or no result could leave. */
export const OFF_SECONDS = 270;
/** What is found later than this doesn't count: the way back is too near. */
export const LAST_SECONDS = OFF_SECONDS - 30;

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
