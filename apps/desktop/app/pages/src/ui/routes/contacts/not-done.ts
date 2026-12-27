import type { OwnAnswer } from '../../this-mac';

type Why = Exclude<Extract<OwnAnswer, { ok: false }>['why'], 'changed'>;
/** Why the app did not do it, in its own words. */
export class NotDone extends Error {
  constructor(
    readonly why: Why,
    readonly field?: string
  ) {
    super(why);
  }
}
