import { isPreference, MAX_CHANGES } from '../preference-key';
import { api } from './api';
import { onPreferenceChange } from './preferences';

const UNSAVED = 'lumen.unsaved';

type Values = Record<string, string>;

/**
 * What the page should use and what Lumen still has to store. Lumen's copy wins, except for a
 * choice that never reached it. A choice only this browser knows is added once.
 */
export function mergePreferences(saved: Values, local: Values, unsaved: string[]) {
  const send = Object.fromEntries(Object.entries(local).filter(([key]) => !(key in saved) || (unsaved.includes(key) && saved[key] !== local[key])));
  return { use: { ...saved, ...send }, send };
}

function localValues(storage: Storage): Values {
  const values: Values = {};
  for (let at = 0; at < storage.length; at++) {
    const key = storage.key(at)!;
    const value = storage.getItem(key);
    if (isPreference(key, value)) values[key] = value;
  }
  return values;
}

/** Lumen takes a limited number of choices at once. The rest follow in the next request. */
export const nextBatch = (values: Values): Values => Object.fromEntries(Object.entries(values).slice(0, MAX_CHANGES));

const waiting: Values = {};
let sending = false;
const remember = () => {
  try {
    const keys = Object.keys(waiting);
    if (keys.length) localStorage.setItem(UNSAVED, JSON.stringify(keys));
    else localStorage.removeItem(UNSAVED);
  } catch { /* Without browser storage only a failed save is lost. */ }
};

/** For projects that were erased for good: nothing about them stays in this browser. */
export function forgetProjects(ids: string[]) {
  const theirs = (key: string) => ids.some((id) => key.startsWith(`project.${id}.`));
  for (const key of Object.keys(waiting)) if (theirs(key)) delete waiting[key];
  for (const storage of [() => localStorage, () => sessionStorage]) {
    try {
      const kept = storage();
      for (const key of Array.from({ length: kept.length }, (_, at) => kept.key(at)!)) if (theirs(key)) kept.removeItem(key);
    } catch { /* Without browser storage nothing is in it. */ }
  }
  remember();
}

async function send() {
  if (sending) return;
  sending = true;
  try {
    while (Object.keys(waiting).length) {
      const batch = nextBatch(waiting);
      // Finishes even when the window closes right after a choice.
      const { gone } = await api<{ gone?: string[] }>('/api/preferences', { method: 'PATCH', body: batch, keepalive: JSON.stringify(batch).length < 60_000 });
      for (const key of Object.keys(batch)) if (waiting[key] === batch[key]) delete waiting[key];
      if (gone) forgetProjects(gone);
      remember();
    }
  } catch { /* Marked as unsaved, and sent with the next choice or the next start. */ }
  sending = false;
}

function keep(values: Values) {
  Object.assign(waiting, values);
  remember();
  void send();
}

/** Brings back every choice before the first render, whatever happened to the page's own storage. */
export async function loadPreferences() {
  try {
    const saved = await api<Values>('/api/preferences', { signal: AbortSignal.timeout(3000) });
    let unsaved: string[] = [];
    try { unsaved = JSON.parse(localStorage.getItem(UNSAVED) ?? '[]') as string[]; } catch { /* Nothing was waiting. */ }
    const { use, send: missing } = mergePreferences(saved, localValues(localStorage), unsaved);
    for (const [key, value] of Object.entries(use)) if (localStorage.getItem(key) !== value) localStorage.setItem(key, value);
    if (Object.keys(missing).length) keep(missing);
  } catch { /* The page still works with what this browser remembers. */ }
  onPreferenceChange((key, value) => { if (isPreference(key, value)) keep({ [key]: value }); });
}
