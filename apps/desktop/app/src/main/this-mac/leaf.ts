import { createHash } from 'node:crypto';

/**
 * What the file of an app may use as well. `import.ts` and `store.ts` load the
 * list of all apps, so an app that loaded them would run in a circle. This file
 * loads nothing of the store.
 */
export class StoreFull extends Error {}

/** Why a file can't be used. Nothing was written. */
export class BadFile extends Error {
  readonly why: 'not-ours' | 'too-new' | 'incomplete' | 'damaged' | 'too-large';
  constructor(why: BadFile['why'], message: string = why) {
    super(message);
    this.why = why;
  }
}

/** Always the same for the same entry, so a second import adds nothing. */
export function copyId(id: string, text: string): string {
  const hex = createHash('sha256').update(`${id}\n${text}`).digest('hex');
  const variant = ((Number.parseInt(hex[16] ?? '0', 16) & 3) | 8).toString(16);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `8${hex.slice(13, 16)}`,
    variant + hex.slice(17, 20),
    hex.slice(20, 32),
  ].join('-');
}
