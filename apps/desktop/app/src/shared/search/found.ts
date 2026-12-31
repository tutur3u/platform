/** What the box shows of an entry on this Mac. */
export type BoxFound = {
  kind: string;
  id: string;
  name: string;
  /** The part of its text that matches, if its name does not. */
  line: string;
  /** The name of the task that this one is part of. */
  partOf?: string;
  /** A moment, or a date without a time. */
  at: number | string | null;
  isDone: boolean;
};

/** The search gives no more than this. */
export const MOST_IN_BOX = 50;
