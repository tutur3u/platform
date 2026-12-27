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
  problem?: 'damaged' | 'unavailable';
  on: boolean;
  saved: boolean;
  round: number;
};
export type ValCatalogue = { ids: string[]; round: number };
