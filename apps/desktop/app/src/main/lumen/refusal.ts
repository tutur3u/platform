export type Refusal =
  | 'data-missing-or-damaged'
  | 'folder-is-a-link'
  | 'no-earlier-records'
  | 'copy-failed';
/** Why the engine opened nothing, by the number it ended with. */
export const REFUSALS = new Map<number | null, Refusal>([
  [74, 'data-missing-or-damaged'],
  [75, 'no-earlier-records'],
  [76, 'copy-failed'],
]);

/** Nothing was changed. Only a person can help, so nobody starts it again. */
export class EngineRefused extends Error {
  readonly why: Refusal;
  constructor(why: Refusal) {
    super(why);
    this.why = why;
  }
}
