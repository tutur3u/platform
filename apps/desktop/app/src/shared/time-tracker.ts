import type { Durations, Pomodoro } from './pomodoro.ts';

export type DayMinutes = { day: string; minutes: number };
export type Session = {
  id: string;
  start: number;
  end: number;
  kind: 'timer' | 'manual' | 'focus';
  note?: string;
  days: DayMinutes[];
};
export type HistoryItem = {
  id: string;
  day: string;
  minutes: number;
  at: number;
  manual?: { start: number; end: number; note: string };
  kind: 'timer' | 'manual' | 'focus' | 'daily' | 'habit' | 'set';
  linked: boolean;
  undo: boolean;
};
export type TrackerView = {
  revision: string;
  /** Somebody is signed in, so the online Track can be opened. */
  signedIn: boolean;
  /** This is the time of this Mac, not that of an account. */
  local: boolean;
  plan: Pomodoro;
  started: number | null;
  linked: boolean;
  canLink: boolean;
  unreadable: boolean;
  pending: boolean;
  overlap: boolean;
  history: HistoryItem[];
};
export type Command =
  | { type: 'start'; linked: boolean }
  | { type: 'begin'; linked: boolean; settings: Durations }
  | {
      type:
        | 'stop'
        | 'cancel'
        | 'pause'
        | 'resume'
        | 'skip'
        | 'reset'
        | 'replace'
        | 'keep';
    }
  | { type: 'correct'; day: string; minutes: number }
  | {
      type: 'manual';
      id: string | null;
      start: number;
      end: number;
      note: string;
    }
  | { type: 'undo'; id: string; linked: boolean };
