import { createHash } from 'node:crypto';
import type { z } from 'zod';
import type { RelationshipStore } from '../db/relationships';
import type { Store } from '../db/store';
import { LumenError } from '../errors';

/** What an action works with. The caller owns the transaction, so several actions are done as a whole or not at all. */
export interface ActionContext { store: Store; relationships: RelationshipStore }

/** Why an action is never done without a press, whatever a setting for small changes says. */
export type Ask = 'deletes' | 'loses' | 'many';

export interface Preview<Look> {
  /** What a person sees before they decide. It can have values, so it is worked out when it is shown, and never stored or sent. */
  look: Look;
  /** Stands for everything the person decides on. Another one since then means that nothing is written. */
  seen: string;
  asks: Ask[];
}

/**
 * One change to datasets, fields or records, the same for a button, a card, a voice and an import. It calls the services
 * that the pages use and has no checks of its own for what those check already.
 */
export interface Action<Input, Look, Done> {
  input: z.ZodType<Input>;
  /** Reads only. Throws a LumenError when it cannot be done. */
  preview(at: ActionContext, input: Input): Preview<Look>;
  /** Writes. Called right after a preview in the same transaction, which gave what the person saw. */
  apply(at: ActionContext, input: Input, look: Look): Done;
  /** Puts back exactly this. When somebody changed it since, it throws `ActionChanged` and the caller's transaction takes back the rest. */
  undo(at: ActionContext, done: Done): void;
}
/** `Done` is kept with a receipt: ids, field keys, versions, times and numbers. The values and names stay in the history. */

export const seenOf = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);

/** What a person looked at, or what an action wrote, is another thing now. `name` says which dataset. */
export class ActionChanged extends LumenError {
  constructor(name?: string) { super('action_changed', 409, name); }
}
