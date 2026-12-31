// The signed list that says which version of the app is the newest. An app reads
// it before it downloads anything, and believes nothing that isn't signed.
//
// The file: { "list": TEXT, "signature": BASE64, "change"?: { "text", "signature" } }
// The list is signed with the main key. The reserve key signs one thing only: a
// change of the main key. Both sign their own first line, so that no signature
// can be used for the other text. Every key has a number, and the highest one
// that the app knows counts. A new key starts the count of the lists afresh.
//
// For whoever makes the lists: a system and a channel have their own changes of
// the key, and every list after a change has to carry the newest one. The numbers
// of the keys go up by one.
//
// For whoever calls this: stop the download of a list at MOST_BYTES and that of
// a file at `release.size`. Save `seen` for this app, system and channel only.
// Tell the person when there was no valid list for long. The built-in key needs
// its number: without one, every change of the key is ignored and nobody notices.
// The app has to handle a damaged `seen` itself, or its updates stay blocked.
import { createHash, createPublicKey, verify } from 'node:crypto';

export const LIST_LINE = 'tuturuuu update list 1\n';
export const CHANGE_LINE = 'tuturuuu update key 1\n';
/** No list is valid for longer than this, so an old one can't be kept for ever. */
export const LONGEST = 60 * 24 * 60 * 60 * 1000;
export const MOST_BYTES = 64 * 1024;
export const LARGEST_FILE = 2 * 1024 ** 3;

/** `code` is for the log and the tests. Nobody reads it in the app. */
export class ListRefused extends Error {
  constructor(code) {
    super(`The update list was refused: ${code}`);
    this.code = code;
  }
}
function need(ok, code) {
  if (!ok) throw new ListRefused(code);
}

const isNumber = (value) => Number.isSafeInteger(value) && value > 0;
const isText = (value, pattern) =>
  typeof value === 'string' && pattern.test(value);
const VERSION = /^(?:0|[1-9]\d{0,3})(?:\.(?:0|[1-9]\d{0,3})){2}$/u;
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/u;

function hasOnly(value, names) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).sort().join() === [...names].sort().join()
  );
}
function parse(text, code) {
  try {
    return JSON.parse(text);
  } catch {
    throw new ListRefused(code);
  }
}
function isSigned(line, text, signature, key) {
  if (typeof text !== 'string' || !isText(signature, /^[A-Za-z0-9+/]{86}==$/u))
    return false;
  try {
    const trusted = createPublicKey({
      key: Buffer.from(key, 'base64'),
      type: 'spki',
      format: 'der',
    });
    return (
      trusted.asymmetricKeyType === 'ed25519' &&
      verify(
        null,
        Buffer.from(line + text),
        trusted,
        Buffer.from(signature, 'base64')
      )
    );
  } catch {
    return false;
  }
}

/** Below zero when `a` is the earlier version, zero when they are the same. */
export function compareVersions(a, b) {
  need(isText(a, VERSION) && isText(b, VERSION), 'version');
  const [left, right] = [a, b].map((one) => one.split('.').map(Number));
  const at = left.findIndex((part, i) => part !== right[i]);
  return at < 0 ? 0 : left[at] - right[at];
}

const PLACE = ['app', 'system', 'channel'];
function needPlace(value, trust) {
  for (const name of PLACE) need(value[name] === trust[name], `other-${name}`);
}

/** The key with the highest number: built in, remembered, or in this change. */
function keyNow(change, trust, seen) {
  const { main, reserve } = trust;
  // The built-in one counts when both have the same number.
  const known = seen && seen.key.number > main.number ? seen.key : main;
  if (change === undefined) return known;
  need(hasOnly(change, ['text', 'signature']), 'change-shape');
  need(
    isSigned(CHANGE_LINE, change.text, change.signature, reserve),
    'change-signature'
  );
  const next = parse(change.text, 'change-shape');
  need(
    hasOnly(next, [...PLACE, 'number', 'key']) &&
      isNumber(next.number) &&
      isText(next.key, /^[A-Za-z0-9+/]{59}=$/u),
    'change-shape'
  );
  needPlace(next, trust);
  return next.number > known.number
    ? { number: next.number, value: next.key }
    : known;
}

function checkShape(list) {
  need(
    hasOnly(list, [
      'app',
      'system',
      'channel',
      'number',
      'made',
      'until',
      'release',
    ]) &&
      isNumber(list.number) &&
      isText(list.made, TIME) &&
      isText(list.until, TIME) &&
      hasOnly(list.release, [
        'version',
        'commit',
        'file',
        'size',
        'sha256',
        'formats',
        'starter',
      ]),
    'shape'
  );
  const { version, commit, file, size, sha256, formats, starter } =
    list.release;
  need(
    isText(version, VERSION) &&
      isText(starter, VERSION) &&
      isText(commit, /^[0-9a-f]{40}$/u) &&
      isText(sha256, /^[0-9a-f]{64}$/u) &&
      isText(file, /^[A-Za-z0-9](?:[._-]?[A-Za-z0-9]){0,99}$/u) &&
      // A list and a file of two different versions don't go together. The
      // file's name needs "-" or "_" on both sides of the version.
      file.split(/[-_]/u).includes(version) &&
      isNumber(size) &&
      size <= LARGEST_FILE &&
      Array.isArray(formats) &&
      formats.length > 0 &&
      formats.every(isNumber),
    'shape'
  );
  const length = Date.parse(list.until) - Date.parse(list.made);
  need(length > 0 && length <= LONGEST, 'length');
}

/**
 * Reads the bytes of a list. `trust` is built into the app: app, system,
 * channel, the main key as { number, value } and the reserve key. `before` is
 * the `seen` that the last call gave back, or undefined on the first start. Save
 * the new `seen` before anything is downloaded.
 */
export function readList(bytes, trust, before, now = Date.now()) {
  if (before) needPlace(before, trust);
  need(bytes.length <= MOST_BYTES, 'size');
  const file = parse(Buffer.from(bytes).toString('utf8'), 'shape');
  need(
    hasOnly(file, ['list', 'signature']) ||
      hasOnly(file, ['list', 'signature', 'change']),
    'shape'
  );
  const key = keyNow(file.change, trust, before);
  need(isSigned(LIST_LINE, file.list, file.signature, key.value), 'signature');
  const list = parse(file.list, 'shape');
  checkShape(list);
  needPlace(list, trust);
  // What lists of an earlier key said about numbers and times counts no more.
  const same =
    before?.key.number === key.number && before.key.value === key.value;
  const seen = same ? before : undefined;
  const sha256 = createHash('sha256').update(file.list).digest('hex');
  if (seen) {
    need(list.number >= seen.number, 'older-list');
    need(list.number > seen.number || sha256 === seen.sha256, 'two-lists');
  }
  // A clock that was set back doesn't make an old list valid again: the time is
  // at least that of the newest list this app has seen.
  const made = Math.max(Date.parse(list.made), seen?.made ?? 0);
  need(Math.max(now, made) < Date.parse(list.until), 'expired');
  const { app, system, channel } = trust;
  return {
    list,
    seen: { app, system, channel, number: list.number, sha256, made, key },
  };
}

/**
 * What the app does with a list that `readList` accepted. `here` says what is
 * running: its version, the starter, the format of the data, and the versions
 * that failed on this computer.
 */
export function choose({ release }, here) {
  if (compareVersions(release.version, here.version) <= 0)
    return { kind: 'current' };
  // Only that version is refused. The next higher one is offered again.
  if (here.refused?.includes(release.version)) return { kind: 'refused' };
  if (!release.formats.includes(here.format)) return { kind: 'other-data' };
  if (compareVersions(here.starter, release.starter) < 0)
    return { kind: 'installer', release };
  return { kind: 'update', release };
}

/** The downloaded file has to be exactly the one in the list. */
export function checkFile(release, { size, sha256 }) {
  need(size === release.size, 'file-size');
  need(sha256 === release.sha256, 'file-sum');
}
