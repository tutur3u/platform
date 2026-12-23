import type { ContextRoom } from '../local-ai/context-room';
import type { Generator } from './types';

/**
 * From this size on, a model on this computer gets a conversation that is only added to, as a cloud model does. A smaller
 * one answers follow-ups better when each question comes with its own records and all rules at the start, which was
 * measured with a model of 4 billion parameters (about 3 GB). To change who gets what, change only this.
 */
export const GROWS_FROM_BYTES = 12_000_000_000;

/** Whether earlier records stay in the conversation. A model whose size nobody says counts as a small one. */
export const growsWith = (generator: Pick<Generator, 'local'>, room?: Pick<ContextRoom, 'bytes'> | null) =>
  !generator.local || (room?.bytes ?? 0) >= GROWS_FROM_BYTES;
