import type { KeyAnswer, KeyList } from '../ai-models.ts';

/** Why a new key was not saved. Nothing of the key was kept. */
export type NotSaved =
  | 'save-engine'
  | 'save-backups'
  | 'save-changed'
  | 'save-keychain';

/** Why Val's list of models didn't come. */
export type NoModels = Extract<
  KeyAnswer,
  'no_connection' | 'no_answer' | 'service_down' | 'unclear'
>;

export type ValReply =
  /**
   * `answer`: what Val said to the key right after it was saved. `connected`:
   * whether the models of the key in use are known.
   */
  | { kind: 'done'; answer?: KeyAnswer; connected?: boolean }
  /** The very same key, or another one with this name, is there already. */
  | { kind: 'already-saved' | 'name-taken' }
  | { kind: 'failed'; why?: NoModels }
  | { kind: 'models'; ids: string[] }
  | { kind: 'text'; text: string; continuation?: string }
  | {
      kind: 'refused';
      code: 'access' | 'filtered' | 'limited';
      seconds?: number;
    }
  | {
      kind:
        | 'not sent'
        | 'key-error'
        | NotSaved
        | 'uncertain'
        | 'cancelled'
        | 'remove-failed';
    };

/** What Val said to a key, or null if it was not asked or it isn't known. */
export function valAnswer(reply: ValReply): KeyAnswer | null {
  if (reply.kind === 'done') return 'accepted';
  if (reply.kind === 'failed') return reply.why ?? null;
  if (reply.kind !== 'refused') return null;
  if (reply.code === 'access') return 'refused';
  return reply.code === 'limited' ? 'limited' : null;
}

export type ValKeyState = KeyList & {
  /** `damaged` is about the key in use. */
  problem?: 'damaged' | 'unavailable';
  on: boolean;
  saved: boolean;
  /** The models of the key in use are known, so Chat can use them. */
  connected?: boolean;
  round: number;
};
export type ValCatalogue = { ids: string[]; round: number };
