/** The one line on Home of this Mac. */
export type Note =
  /** Nothing is written yet, and nobody is signed in. */
  | { is: 'first' | 'here' | 'stays' | 'never' | 'nearly-full' | 'copy-failed' }
  | { is: 'old'; days: number }
  | { is: 'older'; changed: number }
  | {
      is: 'imported';
      added: number;
      copied: number;
      broughtBack: number;
      /** How many of those added went into the trash. */
      trash: number;
    };
