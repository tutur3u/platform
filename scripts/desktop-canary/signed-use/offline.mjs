// When a result may say "without a network". Only facts come in here, so the
// tests can make them up.

/** The network comes back by itself after this, or no result could leave. */
export const OFF_SECONDS = 270;
/** What is found later than this doesn't count: the way back is too near. */
export const LAST_SECONDS = OFF_SECONDS - 30;

/**
 * The ways out in what `netstat -rn` says. macOS keeps some for tunnels of its
 * own that lead nowhere, also on a Mac without any connection.
 */
export const waysOut = (table) =>
  table
    .split('\n')
    .filter((line) => /^default\s/u.test(line))
    .filter((line) => !/^default\s+fe80::%utun\d+\s/u.test(line));

/**
 * `off`, `on` or `late`. One request without an answer is not enough: a slow
 * look-up fails too while the way out is back.
 */
export function judgeOff({ seconds, tables, isReached }) {
  if (!(seconds >= 0 && seconds < LAST_SECONDS)) return 'late';
  if (isReached || tables.some((table) => waysOut(table).length)) return 'on';
  return 'off';
}
