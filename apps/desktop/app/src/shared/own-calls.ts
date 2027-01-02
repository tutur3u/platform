/** What a page of the app gets for a call to this Mac. Never a text from inside. */
export type OwnAnswer =
  | { ok: true; value: unknown }
  | {
      ok: false;
      why:
        | 'not-allowed'
        | 'full'
        | 'disk-full'
        | 'keychain'
        /** Somebody else changed it since the page read it. */
        | 'changed'
        /**
         * It may be done: the app was locked before the answer came. Read again
         * before you repeat it. `add` with the same `id` adds it only once, and
         * answers with what was saved then. So `read` it, and save what somebody
         * typed since with `changeSeen`, or `change` for the older kinds.
         */
        | 'unknown'
        /** Nothing was saved. */
        | 'failed';
      field?: string;
    };

/** What the preload puts into the page as `window.tuturuuu`. */
export type OwnSide = {
  call(name: string, value: unknown): Promise<OwnAnswer>;
  /** Something changed, so the page asks again. */
  onChange(run: () => void): () => void;
  /** The page drops the text that the app keeps for it. `onChange` follows. */
  onClear(run: (reason?: 'account') => void): () => void;
  /** The app is about to close. False: something could not be saved. */
  onSave(run: () => Promise<boolean>): () => void;
  /** The menu or the bar asks for a place, such as `/settings`. */
  onGo(run: (place: string) => void): () => void;
  microphone: {
    /** Nobody may listen any more: close it at once, and say so. */
    onEnd(run: () => void): () => void;
    /** The page has closed it. */
    closed(): void;
  };
};
