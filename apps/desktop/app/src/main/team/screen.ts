import type { TeamScreenId } from '../../shared/team/screens.ts';

/** One request that a page may cause. The address isn't a part of it. */
export type TeamRequest<Shown> = {
  query: Readonly<Record<string, string>>;
  /** Takes the listed fields out of the answer. Null: it isn't what we know. */
  show(answer: unknown): Shown | null;
};

/** One screen for the team, on this side. `team.ts` does everything else. */
export type TeamScreen<Shown = unknown> = {
  id: TeamScreenId;
  /** The smallest question that brings a yes or a no. Usually one row. */
  first?: Readonly<Record<string, string>>;
  /** Whether the server's answer to the first question has the known shape. */
  isAnswer(answer: unknown): boolean;
  /**
   * What the screen remembers from one request to the next. It is thrown away
   * with everything else. The function checks what the page sends, and gives
   * null for anything that isn't exactly right.
   */
  open(): (value: unknown) => TeamRequest<Shown> | null;
};
