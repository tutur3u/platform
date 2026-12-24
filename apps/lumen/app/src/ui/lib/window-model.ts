import { type QueryClient, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useSyncExternalStore } from 'react';
import { type AskChoice, askChoice } from '../../generate/chosen-model';
import { NO_MODEL } from '../../local-ai/catalog';
import { ApiError } from '../api';
import { localStatusQuery } from '../components/model-picker';
import { preferenceKey, readPreference, writePreference } from '../preferences';
import { metaQuery } from '../queries';
import { type SettingValues, settingsQuery } from '../settings-api';
import type { LocalProviderStatus, ProviderInfo } from '../types';
import { sameModel } from './local-model-list';

/** Only in this browser. Names that start with `lumen.` are also kept in Lumen's data and come back in every other one. */
const KEY = 'window-model';
/** What Ask was last changed to, and when. This one is shared, so a pick kept elsewhere from before that is forgotten there too. */
const CHANGED = 'lumen.askChanged';

/**
 * What someone picked in the small window or for a new chat, when, and what Ask was set to then.
 * The latest clear choice wins: Ask changed later takes the pick back. Without `ask` it always counts.
 */
export interface WindowChoice { provider: string; model: string; ask?: string; at?: number }

/** Questions go out with records, so only `ready` may send, and only to a model somebody picked. */
export type WindowModel =
  | { state: 'loading' }
  /** Nobody picked a model yet, or Ask is off. A source alone is not enough. */
  | { state: 'none'; provider?: ProviderInfo }
  /** The picked one cannot answer now. Another one is never taken instead. */
  | { state: 'unavailable'; name: string; provider?: ProviderInfo }
  | { state: 'ready'; provider: ProviderInfo; model: string };

/** The whole choice for Ask in one word: `off` for None, nothing for "Not chosen yet". */
export function askKey(values: SettingValues) {
  const provider = values['default.ask.provider'];
  return !provider || provider === NO_MODEL ? provider ?? '' : `${provider}\n${values['default.ask.model'] ?? ''}`;
}

/** `local` is what the picked local server last said about its models, when it was asked. */
export function windowModel(providers: readonly ProviderInfo[] | undefined, values: SettingValues | undefined, choice?: WindowChoice, local?: LocalProviderStatus): WindowModel {
  if (!providers || !values) return { state: 'loading' };
  const ask = values['default.ask.provider'];
  const picked = choice && (choice.ask === undefined || choice.ask === askKey(values)) ? choice
    : ask && ask !== NO_MODEL ? { provider: ask, model: values['default.ask.model'] ?? '' } : undefined;
  if (!picked) return { state: 'none' };
  const { model } = picked;
  const provider = providers.find((item) => item.id === picked.provider && item.canAnswer);
  if (!provider || !(provider.ready || provider.local)) return { state: 'unavailable', name: model || provider?.label || picked.provider, provider };
  if (!model) return { state: 'none', provider };
  const missing = provider.local && local?.id === provider.id && (local.state !== 'running' || !local.models.some((item) => sameModel(model, item.id)));
  return missing ? { state: 'unavailable', name: model, provider } : { state: 'ready', provider, model };
}

/** When Ask was last changed, as far as this browser knows. */
export function lastChange(stored: string | null): { ask?: string; at: number } {
  try {
    const { ask, at } = JSON.parse(stored ?? '') as { ask?: unknown; at?: unknown };
    if (typeof ask === 'string' && typeof at === 'number') return { ask, at };
  } catch { /* Never changed. */ }
  return { at: 0 };
}
/** A pick this browser kept, unless Ask was changed after it. */
export function keptChoice(stored: string | null, changed: string | null): WindowChoice | undefined {
  try {
    const { provider, model, ask, at } = JSON.parse(stored ?? '') as Partial<WindowChoice>;
    return typeof provider === 'string' && typeof model === 'string' && typeof ask === 'string' && typeof at === 'number' && at > lastChange(changed).at
      ? { provider, model, ask, at } : undefined;
  } catch { return undefined; }
}

let choice: WindowChoice | undefined | null = null;
/** Picks for chats without an answer, by chat. Like their unsent words they last as long as this page. */
const chatPicks = new Map<string, WindowChoice>();
const listeners = new Set<() => void>();
const watchChoice = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const stored = () => { try { return localStorage.getItem(preferenceKey(KEY)); } catch { return null; } };
function currentChoice() {
  return choice === null ? choice = keptChoice(stored(), readPreference(CHANGED)) : choice;
}
/** The pick of a chat, or the small window's. */
const pickOf = (chat?: string) => chat ? chatPicks.get(chat) : currentChoice();
function setPick(next: WindowChoice | undefined, chat?: string) {
  if (chat) {
    if (next) chatPicks.set(chat, next);
    else chatPicks.delete(chat);
  } else {
    const before = currentChoice();
    choice = next;
    try {
      // A pick made while Ask is off lasts as long as this page.
      if (next?.ask !== undefined && next.ask !== NO_MODEL) localStorage.setItem(preferenceKey(KEY), JSON.stringify(next));
      // Another window may have kept a newer one since.
      else if (next || keptChoice(stored(), null)?.at === before?.at) localStorage.removeItem(preferenceKey(KEY));
    } catch { /* Asked again after a reload. */ }
  }
  for (const listener of [...listeners]) listener();
}

/** Later than the last change of Ask, also when another computer's clock is ahead. */
const pickedNow = () => Math.max(Date.now(), lastChange(readPreference(CHANGED)).at + 1);

let seen: string | undefined;
/** Every pick older than the last change of Ask is forgotten, whatever Ask was changed to, also when it was changed back. */
function follow(values: SettingValues) {
  const ask = askKey(values);
  if (seen !== ask && lastChange(readPreference(CHANGED)).ask !== ask) writePreference(CHANGED, JSON.stringify({ ask, at: Date.now() }));
  seen = ask;
  const { at } = lastChange(readPreference(CHANGED));
  for (const chat of [undefined, ...chatPicks.keys()]) {
    const pick = pickOf(chat);
    if (!pick) continue;
    if (pick.ask === undefined) setPick({ ...pick, ask, at: pickedNow() }, chat);
    else if (pick.ask !== ask || pick.at! <= at) setPick(undefined, chat);
  }
}

/** A model pressed in the small window, or for a chat without an answer. It counts at once, until Ask is changed. */
export function pickModel(client: QueryClient, provider: string, model: string, chat?: string) {
  const known = client.getQueryData(settingsQuery.queryKey);
  if (!known) return;
  const pick: WindowChoice = { provider, model };
  setPick(pick, chat);
  // Ask may have been changed elsewhere before this press. The pick is the later choice, so it goes with what is saved now.
  client.fetchQuery({ ...settingsQuery, staleTime: 0 }).then(({ values }) => follow(values),
    () => { if (pickOf(chat) === pick) setPick({ ...pick, ask: askKey(known.values), at: pickedNow() }, chat); });
}
/** What was picked for a chat without an answer. */
export const useChatPick = (chat: string) => useSyncExternalStore(watchChoice, () => chatPicks.get(chat));

const followed = new WeakSet<QueryClient>();
/** Settings also open over the Chat page, where the small window is gone. */
export function followSettings(client: QueryClient) {
  if (followed.has(client)) return;
  followed.add(client);
  client.getQueryCache().subscribe((event) => {
    // Only what was read or saved just now: when a read begins, the values here may be old, and a pick made for the new ones would go.
    if (event.type !== 'updated' || event.action.type !== 'success' || event.query.queryKey[0] !== settingsQuery.queryKey[0]) return;
    const data = client.getQueryData(settingsQuery.queryKey);
    if (data) follow(data.values);
  });
}

/**
 * Who may answer at this moment, in the small window or in a chat without an answer, and what Ask is set to then.
 * `kept` is the model an earlier chat goes on with.
 */
export async function modelNow(client: QueryClient, chat?: string, kept?: WindowChoice): Promise<{ found: WindowModel; chosen: AskChoice }> {
  const [meta, settings] = await Promise.all([client.ensureQueryData(metaQuery), client.fetchQuery({ ...settingsQuery, staleTime: 0 })]);
  follow(settings.values);
  const pick = () => kept ?? pickOf(chat);
  const chosen = { ...askChoice((key) => settings.values[key]), follows: true };
  let found = windowModel(meta.providers, settings.values, pick());
  if (found.state === 'unavailable') found = windowModel((await client.fetchQuery({ ...metaQuery, staleTime: 0 })).providers, settings.values, pick());
  if (found.state !== 'ready' || !found.provider.local) return { found, chosen };
  const local = await client.fetchQuery({ ...localStatusQuery(found.provider.id), staleTime: 0 });
  return { found: windowModel([found.provider], settings.values, pick(), local), chosen };
}

/**
 * Refuses a question whose model is no longer the chosen one. Asked right before every try to send it.
 * Lumen goes on from what Ask was set to then, and checks it again once it has the key.
 */
export async function stillTheModel(client: QueryClient, sent: { provider: string; model: string }, chat?: string) {
  const { found: now, chosen } = await modelNow(client, chat);
  if (now.state === 'ready' && now.provider.id === sent.provider && now.model === sent.model) return chosen;
  throw new ApiError(now.state === 'ready' ? 'chat_model_changed' : now.state === 'unavailable' ? 'chat_model_gone' : 'chat_model_none');
}

/** `kept` is the model of the earlier chat the window shows, which goes on with its own. */
export function useWindowModel(kept?: WindowChoice) {
  const client = useQueryClient();
  const all = useQuery(metaQuery).data?.providers;
  const values = useQuery(settingsQuery).data?.values;
  const chosen = useSyncExternalStore(watchChoice, currentChoice);
  const picked = kept ?? chosen;
  useEffect(() => { followSettings(client); }, [client]);
  useEffect(() => { if (values) follow(values); }, [values]);
  const before = windowModel(all, values, picked);
  const localId = before.state === 'ready' && before.provider.local ? before.provider.id : '';
  const local = useQuery({ ...localStatusQuery(localId), enabled: Boolean(localId) }).data;
  const current = windowModel(all, values, picked, local);
  /** Whether a new chat would be answered by the same one. An earlier chat can have a model of its own. */
  const next = kept ? windowModel(all, values, chosen) : current;
  const stays = current.state === 'ready' && next.state === 'ready' && current.provider.id === next.provider.id && current.model === next.model;
  const providers = all?.filter((item) => item.canAnswer && (item.ready || item.local)) ?? [];
  const provider = 'provider' in current ? current.provider : undefined;
  const choose = (id: string, model: string) => pickModel(client, id, model);
  return {
    current, stays, providers, provider,
    model: current.state === 'ready' ? current.model : current.state === 'unavailable' && provider ? current.name : '',
    choose,
  };
}
