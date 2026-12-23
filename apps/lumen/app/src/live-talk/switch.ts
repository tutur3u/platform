import type { Store } from '../db/store';
import { LumenError } from '../errors';

/** Whether Gemini may look into records during a talk. Off until the person agrees to the notice, in each project of its own. */
const RECORDS = 'voice.records';
const AGREED = 'voice.records.agreed';
/** The person confirmed that a natural talk can hear people near them. Asked once in each project, before the first one. */
const NEARBY = 'voice.natural.agreed';
/** Raise it when the notice says something new, so it is shown again. */
export const NOTICE = 1;

const agreed = (store: Store) => store.getSetting(AGREED) === String(NOTICE);
export const nearbyAgreed = (store: Store) => store.getSetting(NEARBY) === String(NOTICE);
export const recordsOn = (store: Store) => store.getSetting(RECORDS) === 'true' && agreed(store);
export const recordsState = (store: Store) => ({ on: recordsOn(store), agreed: agreed(store), nearby: nearbyAgreed(store) });

/** `paid`: the person says their key is on a paid plan. Lumen cannot see that itself. */
export function setRecords(store: Store, { on, paid }: { on: boolean; paid?: boolean }) {
  if (on && !agreed(store)) {
    if (!paid) throw new LumenError('voice_paid_required', 409);
    store.setSetting(AGREED, String(NOTICE));
  }
  store.setSetting(RECORDS, on ? 'true' : null);
  return recordsState(store);
}

export function agreeNearby(store: Store) {
  store.setSetting(NEARBY, String(NOTICE));
  return recordsState(store);
}
