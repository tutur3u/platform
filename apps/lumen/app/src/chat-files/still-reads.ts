import { LATE, UNREADY } from '../data/picture-run';
import type { RawInput } from '../data/raw-types';

/** An original whose words Lumen reads again by itself, at any moment. */
export const waits = ({ error }: Pick<RawInput, 'error'>) => error === LATE || error === UNREADY;

/**
 * Whether a saved picture without words is read when it is added to a question again. What the chat box says about it and
 * what Send does both ask here, so the box never says that only its name goes when its words do. `reads`: something can.
 */
export const readsIfAdded = (input: Pick<RawInput, 'mime' | 'error'>, text: string | null, reads: boolean) =>
  input.mime.startsWith('image/') && !text?.trim() && (waits(input) || (input.error === 'data_media_needs_setup' && reads));
