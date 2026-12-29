import * as SecureStore from 'expo-secure-store';
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import {
  changePrivateHabits,
  emptyDay,
  localDay,
  readPrivateHabits,
  type HabitAction,
  type PrivateHabits,
} from './privateHabits';

interface Snapshot {
  data: PrivateHabits | null;
  busy: boolean;
  error: 'storage' | 'invalid' | null;
}

// A returning screen must read after any save still in flight on unmount.
const writes = new Map<string, Promise<void>>();

export function privateHabitStore(personId: string) {
  const key = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/iu.test(personId)
    ? `habits.local.v1.${personId.toLowerCase()}`
    : null;
  let snapshot: Snapshot = { data: null, busy: false, error: null };
  const listeners = new Set<() => void>();
  function publish(next: Snapshot) {
    snapshot = next;
    listeners.forEach((listener) => listener());
  }
  async function reload() {
    if (snapshot.busy) return;
    publish({ data: null, busy: true, error: null });
    try {
      if (!key) throw new Error('Missing local profile');
      await writes.get(key);
      const data = readPrivateHabits(await SecureStore.getItemAsync(key));
      publish({ data, busy: false, error: null });
    } catch {
      publish({ data: null, busy: false, error: 'storage' });
    }
  }
  async function apply(action: HabitAction) {
    if (!key || snapshot.busy || !snapshot.data || writes.has(key))
      return false;
    const data = changePrivateHabits(snapshot.data, action, Date.now());
    if (!data) {
      publish({ ...snapshot, error: 'invalid' });
      return false;
    }
    publish({ ...snapshot, busy: true, error: null });
    try {
      const write = SecureStore.setItemAsync(key, JSON.stringify(data), {
        keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      });
      writes.set(key, write);
      await write;
      publish({ data, busy: false, error: null });
      return true;
    } catch {
      // A failed acknowledgement may still have persisted. Read before editing.
      publish({ data: null, busy: false, error: 'storage' });
      return false;
    } finally {
      writes.delete(key);
    }
  }
  return {
    apply,
    reload,
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

// Mount once in the personal shell and pass the result to Home and Habits.
export function usePrivateHabits(personId: string) {
  const store = useMemo(() => privateHabitStore(personId), [personId]);
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const day = useLocalDay();
  useEffect(() => {
    void store.reload();
  }, [store]);
  return {
    ...snapshot,
    day,
    today: snapshot.data ? (snapshot.data.days[day] ?? emptyDay) : null,
    apply: store.apply,
    reload: store.reload,
  };
}

export type PrivateHabitController = ReturnType<typeof usePrivateHabits>;

function useLocalDay() {
  return useSyncExternalStore(subscribeDay, currentDay);
}

function currentDay() {
  return localDay(Date.now());
}

function subscribeDay(refresh: () => void) {
  let timer: ReturnType<typeof setTimeout>;
  function schedule() {
    clearTimeout(timer);
    refresh();
    const midnight = new Date();
    midnight.setHours(24, 0, 0, 0);
    timer = setTimeout(schedule, Math.max(1, midnight.getTime() - Date.now()));
  }
  schedule();
  const subscription = AppState.addEventListener('change', (state) => {
    if (state === 'active') schedule();
  });
  return () => {
    clearTimeout(timer);
    subscription.remove();
  };
}
