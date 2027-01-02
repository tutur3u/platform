// How the trials of an update with a deleted first project read what the app and
// macOS say. Nothing here starts anything, so every rule has a test.

/** Nobody has to decide about green and red. This is neither. */
export const TO_DECIDE = 'TO DECIDE';
/** The older version runs, and the update has to arrive all the same. */
export const SECOND_TRY = 'SECOND TRY';
/** One Mac needs up to two seconds more or less for the same exchange. */
const LEAD_MS = 300;
/** `button` shows only what people see who press it after "When idle" waited. */
export const WAYS = ['restart', 'quit', 'idle', 'button', 'reopen'];

/**
 * The app writes why it did not close for an update that nobody asked for. It
 * looks twice, about three seconds apart, and both looks are one try.
 */
export function triesIn(text) {
  const reasons = text
    .split('\n')
    .map((line) => line.match(/\[chat-close\] (\w+) \d+\s*$/u)?.[1])
    .filter(Boolean);
  return {
    whole: Math.floor(reasons.length / 2),
    isTrying: reasons.length % 2 === 1,
    /** The engine refused the question, which is the fault of these trials. */
    isExpected: reasons.every((reason) => reason === 'error'),
  };
}

/**
 * What the watcher wrote: a time and which folder lies at the place of the app.
 * Returns when the old one went and when the new one came, after `since`.
 */
export function exchangeIn(text, since) {
  const seen = text
    .split('\n')
    .map((line) => line.match(/^(\d+) (\d+|none)$/u))
    .filter(Boolean)
    .map(([, at, folder]) => ({ at: Number(at), folder }));
  const before = seen.findLast(({ at }) => at <= since);
  const later = seen.filter(({ at }) => at > since);
  const went = later.find(({ folder }) => folder !== before?.folder);
  const came = later.findLast(({ folder }) => folder !== 'none');
  if (!before || !went || !came || came.folder === before.folder) return null;
  return { went: went.at - since, came: came.at - since };
}

/** When the installer ended, in ms after `since`. Null: nobody saw it. */
export function endedIn(text, since) {
  const at = text.match(/^(\d+) ended$/mu)?.[1];
  return at ? Number(at) - since : null;
}

/** macOS lists the installer with its process while it waits or works. */
export function installerIn(list, id) {
  const line = list.split('\n').find((one) => one.endsWith(`${id}.ShipIt`));
  return Number(line?.match(/^(\d+)\s/u)?.[1] ?? 0);
}

/** How often the app got all of the zip, and how often it stopped before. */
export function loadsIn(trace, zip) {
  const count = (how) =>
    trace.split('\n').filter((line) => line.startsWith(`GET ${zip} ${how}`))
      .length;
  const [begun, whole, broken] = ['begins', 'ends', 'breaks off'].map(count);
  return { whole, broken, open: begun - whole - broken };
}

/** How many ms after the end to open the app. Null: as soon as it is exchanged. */
export function delayFor(moment, exchange) {
  if (moment === 'exchange') return null;
  return moment === 'before' ? Math.max(0, exchange - LEAD_MS) : moment;
}

/**
 * How near an opening was. Where it prevented the exchange, the installer ends.
 * `isSeen`: it waited for the exchange, so it came after it. Two programs look at
 * the folder every few ms, so the numbers alone could say the opposite.
 */
export function nearness({ at, exchange, ended, isSeen = false }) {
  if (isSeen) return 'right after the exchange was seen';
  const away = (ms, what) =>
    `${Math.abs(ms)} ms ${ms < 0 ? 'before' : 'after'} ${what}`;
  if (exchange) return away(at - exchange.went, 'the exchange');
  return ended === null
    ? 'not exchanged, and nobody saw the installer end'
    : `${away(at - ended, 'the installer gave up')}, not exchanged`;
}

/**
 * The app was opened while the installer worked. The new version is green. The
 * older one is too, but only after a second try. An app that needs a second
 * opening is for a person to judge.
 */
export function judgeOpening({ worked, version, from, to }) {
  if (![from, to].includes(version)) return 'RED';
  if (!worked) return TO_DECIDE;
  return version === to ? 'GREEN' : SECOND_TRY;
}

/** After the button the installer opens the app too, so nobody knows which did. */
export function howOpened(by, isSecond) {
  if (isSecond) return 'after a second opening';
  return by === 'quit'
    ? 'after the first opening'
    : 'somebody and the installer opened it';
}

/** `lsof -Fn` of the program itself. Moved files have another path. */
export const runsFromPlace = (text, program) =>
  text
    .split('\n')
    .some((line) => line.startsWith('n') && line.slice(1) === program);
