// What `chat-check.mjs` decides, apart from the Mac that it needs.
import assert from 'node:assert/strict';
import { admitsNativeService } from '../../apps/desktop/app/src/main/engine/contract.ts';

/** The chat is called Mira. An older version has it in its menu as Lumen. */
export const CHAT = 'Mira';
export const OLDER_CHAT = 'Lumen';

/** `folder` is where the app keeps its data, and macOS knows the app by `id`. */
export const APPS = {
  stable: {
    name: 'Tuturuuu',
    folder: 'Tuturuuu Desktop',
    id: 'com.tuturuuu.desktop',
  },
  nightly: {
    name: 'Tuturuuu (Nightly)',
    folder: 'Tuturuuu Nightly',
    id: 'com.tuturuuu.desktop.nightly',
  },
};

/**
 * The name that the menu of this very app has for its chat, from the text of its
 * archive, or null. The app has it once in each of its two languages.
 */
export function chatIn(app) {
  const names = [...app.matchAll(/^ +lumen: '([^'\n]+)',$/gmu)]
    .map(([, name]) => name)
    .filter((name) => name === CHAT || name === OLDER_CHAT);
  return names.length === 2 && names[0] === names[1] ? names[0] : null;
}

/**
 * What the page of the chat says when the engine did not start, or did not give
 * the chats. The second is all that it says about an engine that did not start,
 * in full because the news of the app have its beginning too.
 */
export const FAILED =
  'chats couldn’t be read|AI isn’t ready yet\\. Please try again';

/** An error on the page wins over everything else that it says. */
export const stateOf = (isEmpty, isFailed) =>
  isFailed ? 'failed' : isEmpty ? 'ready' : null;

/** What the build wrote into the app about its engine. */
export function noteIn(app) {
  const found = [
    ...app.matchAll(/export const SOURCE = (\{[^{}]*"format"[^{}]*\});/gu),
  ];
  assert.equal(found.length, 1, 'Expected one note about the engine');
  return JSON.parse(found[0][1]);
}

/** Only a Stable from before the contract goes without it, and never a Nightly. */
export const hasContract = (name, app) =>
  name !== 'stable' || app.includes('nativeContract');

/**
 * Whether the engine that runs is made for this app. An engine without pages
 * names no version, so its contract and format are asked for. One from before the
 * contract has pages, and it has to name its version. That the note and the bytes
 * of the engine are the pinned ones is checked before the signing, by
 * `desktop-nightly-release/audit.mjs`.
 */
export const fitsNote = (note, said, needsContract = true) =>
  /^\d+\.\d+\.\d+$/u.test(note.engine ?? '') &&
  Number.isSafeInteger(note.format) &&
  note.format === said.format &&
  (needsContract
    ? (said.version === undefined || said.version === note.engine) &&
      admitsNativeService(said, false)
    : said.version === note.engine);

/**
 * Whether macOS is still putting an update of this app in place. `launchctl list`
 * keeps the line after the work, with a dash instead of its process.
 */
export const isInstallingIn = (list, id) =>
  list
    .split('\n')
    .some((line) => /^\d/u.test(line) && line.endsWith(`\t${id}.ShipIt`));

/** Finds a chat in the list by the beginning of its line. */
export const titleWords = (title) =>
  `^${title.replace(/[\\^$.*+?()[\]{}|]/gu, '\\$&')}`;
