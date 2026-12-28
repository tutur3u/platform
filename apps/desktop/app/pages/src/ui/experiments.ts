import { useSyncExternalStore } from 'react';
import { readPreference, writePreference } from './preferences';

/** Pages chosen one by one, stored as the list of those that are on. Their addresses always work. */
export const EXPERIMENTS = ['chat', 'tasks', 'notes', 'calendar'] as const;
export type Experiment = (typeof EXPERIMENTS)[number];

/** Pages in the sidebar that a person can take out of it. Home always stays. */
export const OPTIONAL_TABS = ['explorer', 'graph'] as const;
export type OptionalTab = (typeof OPTIONAL_TABS)[number];

const listeners = new Set<() => void>();

function subscribe(notify: () => void) {
  listeners.add(notify);
  window.addEventListener('storage', notify);
  return () => {
    listeners.delete(notify);
    window.removeEventListener('storage', notify);
  };
}

/** A stored set of names out of a fixed list. `upgrade` reads a stored list, `seal` completes one before it is stored. */
function choices<T extends string>(key: string, all: readonly T[], upgrade = (names: string[]) => names, seal = upgrade) {
  const read = () => readPreference(key) ?? '';
  const parse = (value: string) => {
    const names = upgrade(value.split(','));
    return all.filter((item) => names.includes(item));
  };
  return {
    set(name: T, on: boolean) {
      const kept = parse(read()).filter((item) => item !== name);
      writePreference(key, seal(on ? [...kept, name] : kept).join(','));
      for (const listener of listeners) listener();
    },
    use: () => new Set<T>(parse(useSyncExternalStore(subscribe, read))),
  };
}

/** Chat is on until it is switched off, which is stored as its own word: a list without either says nothing about Chat. */
export const upgradePages = (names: string[]) => names.includes('chat') || names.includes('chat-off') ? names : [...names, 'chat'];
export const sealPages = (names: string[]) => names.includes('chat') ? names : [...names, 'chat-off'];
const experiments = choices('lumen.experiments', EXPERIMENTS, upgradePages, sealPages);
export const setExperiment = experiments.set;
export const useExperiments = experiments.use;

/** Data and Autopilot became Explorer, which stays hidden only for someone who had hidden both. */
export const upgradeTabs = (names: string[]) => names.includes('data') && names.includes('autopilot') ? [...names, 'explorer'] : names;
const hidden = choices('lumen.hiddenTabs', OPTIONAL_TABS, upgradeTabs, (names) => names);
export const hideTab = hidden.set;
export const useHiddenTabs = hidden.use;
