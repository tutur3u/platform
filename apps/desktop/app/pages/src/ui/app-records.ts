import type {
  Change,
  Kept,
  RecordApp,
  RecordState,
} from '../../../src/shared/app-records/changes';
import { call, type OwnAnswer } from './this-mac';

export type Got<Value> =
  | { ok: true; value: Value }
  | Extract<OwnAnswer, { ok: false }>;

async function ask<Value>(name: string, value: object): Promise<Got<Value>> {
  const got = await call(name, value, 'unknown');
  return got.ok ? { ok: true, value: got.value as Value } : got;
}

/** The records of one app. Its page reaches only those, in the place that is open now. */
export const recordsOf = (app: RecordApp) => ({
  /** Ask this first: `too-new` and `closed` each need words of their own. */
  state: () => ask<RecordState>(`${app}.state`, {}),
  read: <Value>(name: string, given: object = {}) =>
    ask<Value>(`${app}.read`, { name, given }),
  /**
   * One save: all of it or nothing, in this order. `request` is a random UUID for what the person did. Send the same one
   * again after `unknown` or `failed`: it is saved only once, and the answer is the first one.
   */
  save: (request: string, changes: readonly Change[]) =>
    ask<Kept[]>(`${app}.save`, { request, changes }),
  /** Now and for good. Tuturuuu asks the person itself. False: nothing was deleted. `left` still stay, as other entries need them. */
  emptyTrash: () => ask<false | { left: number }>(`${app}.emptyTrash`, {}),
  /** Only in the state `damaged`. Tuturuuu shows the copies and asks the person itself. False: nothing changed. */
  goBack: () => ask<boolean>(`${app}.goBack`, {}),
  /** All of this app on this Mac. Tuturuuu asks the person itself. False: nothing was deleted. */
  deleteAll: () => ask<boolean>(`${app}.deleteAll`, {}),
});
