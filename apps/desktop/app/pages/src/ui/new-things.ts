import { useSyncExternalStore } from 'react';
import type { StoredRecord } from './types';

/** Something that is being made, over whatever page is open. */
export type NewThing = { /** What was typed before the kind was chosen. */ name?: string } & (
  | { kind: 'record'; collection?: string; /** Instead of a message that leads to the new record. */ onCreated?: (record: StoredRecord) => void }
  | { kind: 'event'; day?: string }
  | { kind: 'relationship'; /** The record it starts from. */ from?: string }
  | { kind: 'dataset' }
  | { kind: 'data'; collection?: string }
);

interface State { choosing: boolean; thing?: NewThing }
let state: State = { choosing: false };
const listeners = new Set<() => void>();
/** What begins once the list is gone and the keyboard is back where it was. */
let after: (() => void) | undefined;
/** What had the keyboard when it began. It gets it back at the end. */
let before: HTMLElement | undefined;
const idle = ({ choosing, thing }: State) => !choosing && !thing;
const update = (next: State) => {
  if (idle(state) && !idle(next)) before = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
  state = next;
  for (const listener of [...listeners]) listener();
};
const watch = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

/** The list of what can be made. While something is being made it stays away, so no form loses what was typed. */
export const chooseNew = (choosing = true) => { if (!choosing || !state.thing) update({ ...state, choosing }); };
export const openNew = (thing: NewThing) => update({ choosing: false, thing });
export const closeNew = () => update({ choosing: false });
/** Leaves the list for something that has a place of its own. */
export const leaveNew = (then: () => void) => { if (idle(state)) then(); else { after = then; closeNew(); } };
export const useNew = () => useSyncExternalStore(watch, () => state, () => state);

export function giveKeyboardBack() {
  const place = before;
  before = undefined;
  if (place?.isConnected && place !== document.body) place.focus({ preventScroll: true });
  const next = after;
  after = undefined;
  next?.();
}

/** The dataset the last record was made in while Lumen is open. */
let last: string | undefined;
export const lastDataset = () => last;
export const rememberDataset = (id: string) => { last = id; };
