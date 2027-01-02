/** The services whose keys Tuturuuu can save. No other name passes. */
export const KEY_PROVIDERS = [
  'openai',
  'anthropic',
  'google',
  'tuturuuu-ai',
] as const;
export type KeyProvider = (typeof KEY_PROVIDERS)[number];

/** `unsure`: a program on this Mac that may let another computer do the work. */
export type ModelPlace = 'device' | 'unsure' | 'network' | 'cloud';

export type ReadyModel = {
  provider: string;
  label: string;
  model: string;
  name?: string;
  place: ModelPlace;
};
/** A model by its name alone. Where it runs is looked up each time. */
export type ModelName = Pick<ReadyModel, 'provider' | 'model'>;

/** Work that Lumen does with a model without being asked each time. */
export const OWN_JOBS = ['ask', 'suggest', 'connect'] as const;
export type OwnJob = (typeof OWN_JOBS)[number];

/**
 * `gone`: it is in the list, but was not found where keys are kept.
 * `removing`: it isn't used any more, and isn't deleted for sure yet.
 * `damaged`: something is there, but no key can be read from it.
 */
export type SavedKeyState = 'saved' | 'gone' | 'removing' | 'damaged';
/** A saved key as a page sees it. No part of the key itself is in it. */
export type SavedKey = { id: string; label: string; state: SavedKeyState };
export type ProviderKeys = {
  provider: KeyProvider;
  label: string;
  /** The key that is used, or null. */
  active: string | null;
  /** The person or macOS refused that key when it was needed. */
  refused: boolean;
  keys: SavedKey[];
};

/** What is the same for each service with keys, whoever keeps them. */
export type KeyList = Pick<ProviderKeys, 'active' | 'keys'>;

/** The first name of this form that is not taken yet, letter case aside. */
export function freeName(
  taken: readonly string[],
  numbered: (n: number) => string
): string {
  const names = new Set(taken.map((name) => name.toLocaleLowerCase()));
  let n = 1;
  while (names.has(numbered(n).toLocaleLowerCase())) n += 1;
  return numbered(n);
}

/** The names of keys as they are shown, in their order. None stays empty. */
export function shownNames(
  keys: readonly Pick<SavedKey, 'label'>[],
  numbered: (n: number) => string
): string[] {
  const names = keys.map(({ label }) => label);
  names.forEach((name, at) => {
    if (!name) names[at] = freeName(names, numbered);
  });
  return names;
}

/** What a service said to one key, when the person asked. */
export const KEY_ANSWERS = [
  ...['accepted', 'refused', 'not_allowed', 'no_credit', 'limited'],
  ...['no_connection', 'no_answer', 'service_down', 'unclear'],
] as const;
export type KeyAnswer =
  | ('accepted' | 'refused' | 'not_allowed' | 'no_credit' | 'limited')
  | ('no_connection' | 'no_answer' | 'service_down' | 'unclear');

/**
 * What became of a replacement, once the new key is saved. `isUsed`: it took
 * the place of the old one. `removed`: the old one is gone for sure.
 */
export type Replaced = { id: string; isUsed: boolean; removed: boolean };

/**
 * Where a new key would go. Only the keychain takes one. `never`: this app
 * saves no keys. Null while nobody can tell.
 */
export type KeysHere = 'keychain' | 'file' | 'never' | null;

export type AiModelsState = {
  /** The engine isn't there yet, so this is what it said last. */
  waiting?: boolean;
  /** No model provider has been queried for this snapshot. */
  discoveryPending?: boolean;
  /** AI was turned off in Lumen itself. Then Chat uses no model either. */
  isOff: boolean;
  models: ReadyModel[];
  /** Services that have no model ready. */
  more: { provider: string; label: string; need: 'key' | 'setup' | 'wait' }[];
  /** What the person chose for Chat, also while it isn't ready. */
  chat: ModelName | null;
  /** What works by itself uses these. The choice for Chat changes none. */
  jobs: Record<OwnJob, ReadyModel | null>;
  /** Whether Lumen may read records in the background. */
  background: boolean;
  /** This app has paused all of that work. Then none of it runs. */
  isPaused: boolean;
  keys: KeysHere;
  /** Null when the list of keys can't be read. */
  providers: ProviderKeys[] | null;
};

/** Every answer: a value, or a fixed word for what is in the way. */
export type AiModelsAnswer<Value> = { value: Value } | { code: string };

/** What the engine may say, and what this part says itself. */
export const AI_MODELS_CODES = [
  ...['invalid_key', 'invalid_key_label', 'key_not_saved', 'key_changed'],
  ...['key_slot_changed', 'key_slots_damaged', 'key_not_set', 'unknown_key'],
  ...['keychain_unavailable', 'keychain_off', 'key_removal_pending'],
  ...['own_key_unreadable', 'workspace_deleted', 'invalid_request'],
  /** The very same key is there under another name. Nothing was added. */
  'key_already_saved',
  /** Another change of a key is still going on. */
  ...['key_file_busy', 'key_change_running'],
  /** The folder of the engine was replaced while it ran. */
  'data_folder_changed',
  /** The person or macOS didn't give the key out. */
  ...['key_denied', 'key_unavailable'],
  /** Nothing may leave: the app is offline, or the project stays here. */
  ...['offline_on', 'offline_stopped'],
  ...['project_stays_here', 'stays_here_stopped'],
  /** What came from the web never goes to Tuturuuu's own servers. */
  'web_ours',
  /** This engine has no way to check a key. */
  'cannot_check',
  /** The app can't say that its own files are as they were. Nothing was sent. */
  'app_unconfirmed',
  /** Nobody can tell where a key would go, or it would go into a file. */
  'keys_refused',
  /** macOS has no keychain for this person. Nothing was sent. */
  'keychain_missing',
  /** macOS didn't say whether there is one. Nothing was sent. */
  'keychain_unclear',
  /** This app saves no keys. */
  'keys_never',
  /** Keys go to another place than the person was told. Nothing was sent. */
  'key_place_changed',
  /** It was saved, and a file for keys was there right after. */
  'key_maybe_in_file',
  /** The model isn't in the list any more. */
  'model_gone',
  /** AI is off in Lumen, so nothing can be chosen. */
  'turned_off',
  /** This Mac could not keep the choice. */
  'not_kept',
  /** The person said no, or left. */
  'cancelled',
  /** Lumen isn't running. */
  'offline',
  /** Another version of Lumen than this was compared with. */
  'other_version',
  /** It may be done or not. The list can tell. */
  'unknown',
  'failed',
] as const;
export type AiModelsCode = (typeof AI_MODELS_CODES)[number] | (string & {});
