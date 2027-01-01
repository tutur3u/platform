// What `chat-check.mjs` decides, apart from the Mac that it needs.
import assert from 'node:assert/strict';

/** `folder` is where the app keeps its data. */
export const APPS = {
  stable: { name: 'Tuturuuu', folder: 'Tuturuuu Desktop' },
  nightly: { name: 'Tuturuuu (Nightly)', folder: 'Tuturuuu Nightly' },
};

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

/** The app itself compares these two before it lets the chat begin. */
export const fitsNote = (note, said) =>
  typeof note.engine === 'string' &&
  note.engine === said.version &&
  Number.isSafeInteger(note.format) &&
  note.format === said.format;

/** Finds a chat in the list by the beginning of its line. */
export const titleWords = (title) =>
  `^${title.replace(/[\\^$.*+?()[\]{}|]/gu, '\\$&')}`;
