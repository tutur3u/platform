import type { OwnAnswer } from '../../this-mac';

/** Taken from the app itself, so that a new reason without a text here fails the types. */
export type Why =
  | Extract<OwnAnswer, { ok: false }>['why']
  /** The form is no longer in this planner (deleted, or another planner is open). */
  | 'gone';

/** Why the app did not do it, in its own words. */
export class NotDone extends Error {
  constructor(readonly why: Why) {
    super(why);
  }
}
