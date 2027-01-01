// What `chat-check.mjs` decides, apart from the Mac that it needs.
import assert from 'node:assert/strict';
import { admitsNativeService } from '../../apps/desktop/app/src/main/engine/contract.ts';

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

/** The chat is called Mira. An older version has it in its menu as Lumen. */
export const CHAT = 'Mira';
export const OLDER_CHAT = 'Lumen';

/**
 * Whether the engine that runs is made for this app. An engine without pages
 * names no version, so its contract and format are asked for. That the note and
 * the bytes of the engine are the pinned ones is checked before the signing, by
 * `desktop-nightly-release/audit.mjs`.
 */
export const fitsNote = (note, said) =>
  /^\d+\.\d+\.\d+$/u.test(note.engine ?? '') &&
  Number.isSafeInteger(note.format) &&
  note.format === said.format &&
  (said.version === undefined || said.version === note.engine) &&
  admitsNativeService(said, false);

/** Finds a chat in the list by the beginning of its line. */
export const titleWords = (title) =>
  `^${title.replace(/[\\^$.*+?()[\]{}|]/gu, '\\$&')}`;
