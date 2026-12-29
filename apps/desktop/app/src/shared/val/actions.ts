export type ValReply =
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
        | 'uncertain'
        | 'cancelled'
        | 'done'
        | 'remove-failed';
    };

export type ValKeyState = {
  /** `elsewhere`: this app takes no key, but the Canary does. */
  problem?: 'damaged' | 'unavailable' | 'elsewhere';
  on: boolean;
  saved: boolean;
  round: number;
};
export type ValCatalogue = { ids: string[]; round: number };
