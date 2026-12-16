import { renameMeetCall } from '@tuturuuu/internal-api';

/** The title field while it has focus: its text and caret, not saved yet. */
export type MeetingTitleEdit = {
  text: string;
  selection: readonly [number, number];
};

export type MeetingTitleState = {
  /** The title to show: the last one confirmed in the field. */
  title: string;
  edit: MeetingTitleEdit | null;
  /** The last save failed and the person has not been told yet. */
  failed: boolean;
};

export type MeetingTitleControl = ReturnType<typeof createMeetingTitle>;

/**
 * One meeting's title across the pre-join stages. The stage remounts while an
 * instant meeting is created and its room page loads, so the text, the caret
 * and an unsaved title live here instead of in the field. A title confirmed
 * before the meeting exists is saved as soon as it does. Saves run one at a
 * time, so an older title never lands after a newer one, and a failed save
 * puts the stored title back.
 */
export function createMeetingTitle(title: string, id?: string) {
  let meetingId = id;
  let stored = title;
  let state: MeetingTitleState = { title, edit: null, failed: false };
  let saving = false;
  const listeners = new Set<() => void>();
  const savedListeners = new Set<(title: string) => void>();

  const set = (patch: Partial<MeetingTitleState>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };

  /** Shows the stored title, also in a focused field nobody has typed in. */
  const showStored = (failed: boolean) => {
    const untouched = state.edit?.text === state.title;
    set({ title: stored, failed, ...(untouched ? { edit: null } : {}) });
  };

  const save = async () => {
    if (!meetingId || saving) return;
    saving = true;
    try {
      while (state.title !== stored) {
        const next = state.title;
        try {
          stored = (await renameMeetCall(meetingId, next)).name;
        } catch {
          // A newer title confirmed meanwhile is still tried.
          if (state.title === next) showStored(true);
          continue;
        }
        if (state.title === next) showStored(false);
        for (const listener of savedListeners) listener(stored);
      }
    } finally {
      saving = false;
    }
  };

  return {
    read: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Called with each title the server stored. */
    onSaved: (listener: (title: string) => void) => {
      savedListeners.add(listener);
      return () => {
        savedListeners.delete(listener);
      };
    },
    edit: (edit: MeetingTitleEdit | null) => set({ edit }),
    /** Confirms the field's text; blank text keeps the current title. */
    commit: () => {
      const next = state.edit?.text.trim();
      set({ edit: null, ...(next ? { title: next } : {}) });
      void save();
    },
    /** The meeting now exists, stored under `name`. */
    attach: (createdId: string, name: string) => {
      meetingId = createdId;
      stored = name;
      void save();
    },
    /** The room reported a title, for example from a co-host's rename. */
    receive: (name: string) => {
      const unsaved = state.title !== stored;
      stored = name;
      if (!unsaved) showStored(state.failed);
    },
    acknowledgeFailure: () => set({ failed: false }),
  };
}
