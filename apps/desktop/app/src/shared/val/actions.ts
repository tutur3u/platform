/** Why a new key was not saved. Nothing of the key was kept. */
export type NotSaved =
  | 'save-engine'
  | 'save-backups'
  | 'save-changed'
  | 'save-keychain';

export type ValReply =
  /** `connected`: after a key was saved, whether Val has answered with it. */
  | { kind: 'done'; connected?: boolean }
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
        | 'failed'
        | NotSaved
        | 'uncertain'
        | 'cancelled'
        | 'remove-failed';
    };

export type ValKeyState = {
  problem?: 'damaged' | 'unavailable';
  on: boolean;
  saved: boolean;
  /** Its models are known, so Chat can use them. */
  connected?: boolean;
  round: number;
};
export type ValCatalogue = { ids: string[]; round: number };
