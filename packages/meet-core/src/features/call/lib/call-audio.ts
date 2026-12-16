import { useSyncExternalStore } from 'react';

export type CallAudioSnapshot = {
  /** Feeds this viewer muted for themselves, by tile key. */
  silenced: ReadonlySet<string>;
  /** Feeds whose playback the browser refused until a press, by tile key. */
  blocked: ReadonlySet<string>;
  /** Blocked feeds a shown tile already offers its own retry for. */
  covered: ReadonlySet<string>;
};

/**
 * One call's remote audio state, shared by the always-mounted audio pipeline
 * and the stage UI. Playback lives outside tiles and the stage, so layout,
 * paging and tab visibility never decide whether a speaker is heard.
 */
export function createCallAudio() {
  let snapshot: CallAudioSnapshot = {
    silenced: new Set(),
    blocked: new Set(),
    covered: new Set(),
  };
  const listeners = new Set<() => void>();
  const elements = new Map<string, HTMLMediaElement>();
  const set = (field: keyof CallAudioSnapshot, key: string, on: boolean) => {
    if (snapshot[field].has(key) === on) return;
    const next = new Set(snapshot[field]);
    if (on) next.add(key);
    else next.delete(key);
    publish({ ...snapshot, [field]: next });
  };
  const publish = (next: CallAudioSnapshot) => {
    snapshot = next;
    for (const listener of listeners) listener();
  };
  return {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    toggleSilence: (key: string) =>
      set('silenced', key, !snapshot.silenced.has(key)),
    setBlocked: (key: string, blocked: boolean) => set('blocked', key, blocked),
    setCovered: (keys: ReadonlySet<string>) => {
      const same =
        keys.size === snapshot.covered.size &&
        [...keys].every((key) => snapshot.covered.has(key));
      if (!same) publish({ ...snapshot, covered: new Set(keys) });
    },
    register: (key: string, element: HTMLMediaElement) => {
      elements.set(key, element);
      return () => {
        if (elements.get(key) === element) elements.delete(key);
      };
    },
    /** Retry every blocked feed; call inside a press so the browser allows it. */
    resume: () => {
      for (const key of snapshot.blocked) {
        const element = elements.get(key);
        // A feed that already ended has nothing left to retry.
        if (!element) {
          set('blocked', key, false);
          continue;
        }
        void element
          .play()
          ?.then(() => set('blocked', key, false))
          .catch(() => {});
      }
    },
  };
}
export type CallAudio = ReturnType<typeof createCallAudio>;

/** Remote audio routing the call shell chooses for every feed. */
export type CallAudioSettings = {
  store: CallAudio;
  /** Same-room shared audio: every remote feed stays silent on this device. */
  suppressed: boolean;
  /** Microphones the playback trial mutes here. */
  trialMutedMics?: ReadonlyMap<string, string>;
  /** Microphones in this device's room, muted to avoid echo. */
  sameRoomMutedMics?: ReadonlySet<string>;
  /** The chosen speaker; undefined keeps the element's default. */
  outputDeviceId?: string;
};

export function useCallAudioSnapshot(store: CallAudio) {
  return useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot
  );
}
