import { LumenError, NOT_HERE, OFFLINE_CODES } from '../errors';
import { NO_MODEL } from '../local-ai/catalog';
import { stoppedByKey } from '../secrets/store-errors';

/** What Ask, or Generate, is set to: a source and its model, off, or nothing yet. */
export interface AskChoice {
  provider: string | null; model: string | null;
  /** The model picked with it lasts only until Ask is changed, as in the small window and in a chat without an answer. */
  follows?: boolean;
}

type Task = 'ask' | 'generate';
type Read = (key: `default.${Task}.${'provider' | 'model'}`) => string | null | undefined;
const savedChoice = (task: Task, read: Read): AskChoice => ({ provider: read(`default.${task}.provider`) || null, model: read(`default.${task}.model`)?.trim() || null });
export const askChoice = (read: Read) => savedChoice('ask', read);

/** The setting that a job's model came from, and what it was when the job began. */
export interface ModelSetting { now: () => AskChoice; seen: AskChoice; none: 'suggest_no_model' | 'generate_no_model' }

/** Made when a job begins, before any wait. Work on a chat follows Ask; making records, by hand or from raw data, follows Generate. */
export function modelSetting(store: { getSetting: (key: string) => string | null }, task: Task): ModelSetting {
  const now = () => savedChoice(task, (key) => store.getSetting(key));
  return { now, seen: now(), none: task === 'ask' ? 'suggest_no_model' : 'generate_no_model' };
}

/** Whether a request ended before anything left: its key or its model could not be used, the cost limit of the day has no room for it, or a record it needs is gone or can't go along. */
export const stoppedBeforeSending = (code: string) => stoppedByKey(code) || code.startsWith('chat_tag_') || ['suggest_no_model', 'generate_no_model', 'suggest_model_changed', 'daily_cost_reached', 'record_erased', 'local_model_left_out', 'web_ours', ...OFFLINE_CODES].includes(code) || NOT_HERE.has(code);

/** The same for a chat, where the page can refuse too. The words for all of these say that nothing was sent. */
export const heldBack = (code: string) => stoppedBeforeSending(code) || ['chat_model_none', 'chat_model_changed', 'chat_model_gone'].includes(code);

const off = ({ provider }: AskChoice) => !provider || provider === NO_MODEL;
/** Whether the setting was turned off since the job began. */
export const turnedOff = ({ now, seen }: ModelSetting) => !off(seen) && off(now());

/**
 * A check for right before a question is sent. Getting there can take minutes, while the system asks for the
 * saved key or another answer goes first, and nothing may go to a model the person has given up since.
 * `seen` is what Ask was set to when they sent it. A chat with answers keeps its own model when the one for Ask
 * changes, but turning Ask off stops that one too.
 */
export function stillChosen({ now, seen, none }: ModelSetting, target: { provider: string; model: string; defaultModel: string }) {
  const names = ({ provider, model }: AskChoice) => provider === target.provider && (model || target.defaultModel) === target.model;
  return () => {
    const current = now();
    if (current.provider === seen.provider && (off(current) || current.model === seen.model)) return;
    if (off(current)) throw new LumenError(none, 409);
    if ((seen.follows || names(seen)) && !names(current)) throw new LumenError('suggest_model_changed', 409);
  };
}

/** Taken before records are read for a request. The check fails once any was deleted for good since, as the request may hold it. */
export function noneErased(store: { erasures: string }) {
  const { erasures } = store;
  return () => { if (store.erasures !== erasures) throw new LumenError('record_erased', 409); };
}
