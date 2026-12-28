import type { OwnAnswer, OwnSide } from '../../../src/shared/own-calls';

export type { OwnAnswer } from '../../../src/shared/own-calls';

declare global {
  interface Window {
    /** Put there by the preload of the app, and by nothing else. */
    readonly tuturuuu?: OwnSide;
  }
}

const FAILED: OwnAnswer = { ok: false, why: 'failed' };
const nothing = () => {};

/** Asks this Mac. It never throws: `{ ok: true, value }` or `{ ok: false, why }`. */
export async function call(
  name: string,
  values: object = {},
  onLostReply: 'failed' | 'unknown' = 'failed'
): Promise<OwnAnswer> {
  try {
    return (await window.tuturuuu?.call(name, values)) ?? FAILED;
  } catch {
    return { ok: false, why: onLostReply };
  }
}

const SAVE_WORDS = [
  'saved',
  'cancelled',
  'busy',
  'wrong_ending',
  'too_large',
  'disk_full',
] as const;
export type Saved = (typeof SAVE_WORDS)[number] | 'unknown' | 'failed';

/** Offers a file, and the person chooses the place. Only just after a click, so have the bytes ready before it. */
export async function saveFile(
  name: string,
  kind: 'png' | 'jpg' | 'webp' | 'vcf' | 'md' | 'json',
  bytes: Uint8Array
): Promise<Saved> {
  const answer = await call('saveFile', { name, kind, bytes });
  // `unknown`: the app was locked just then, so the file may be there.
  if (!answer.ok) return answer.why === 'unknown' ? 'unknown' : 'failed';
  return SAVE_WORDS.find((word) => word === answer.value) ?? 'failed';
}

/** Runs when something on this Mac changed. Calling the result takes it back, as with the three below. */
export const onChange = (run: () => void): (() => void) =>
  window.tuturuuu?.onChange(run) ?? nothing;

/** Runs when the page must drop the text that the app keeps for it. Then ask for it again. */
export const onClear = (run: (reason?: 'account') => void): (() => void) =>
  window.tuturuuu?.onClear(run) ?? nothing;

/** Runs before the app closes. Save what is typed, and answer false if that did not work. */
export const onSave = (run: () => Promise<boolean>): (() => void) =>
  window.tuturuuu?.onSave(run) ?? nothing;

/** Runs when the bar or the menu asks for a place. Only the frame needs it. */
export const onGo = (run: (place: string) => void): (() => void) =>
  window.tuturuuu?.onGo(run) ?? nothing;
