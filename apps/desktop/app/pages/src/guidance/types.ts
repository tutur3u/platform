import type { Keep } from '../chat-changes/added-since';
import type { LinkedRecord } from '../db/links';
import type { FactSourceKind } from '../facts/types';
import type { RepeatFound, RepeatQuestion } from '../domain/repeat-words';
import type { FinderModel, Place } from '../review/types';

/** Linked work that is late, close or without a date. birthday: a contact's, close by. birth: a day written elsewhere that could be the contact's birthday. repeats: a repeating event that is close. repeat: words in the record that describe a repeat it does not have. rhythm: similar records that come at regular times. */
export const NEXT = ['birthday', 'overdue', 'soon', 'repeats', 'open', 'birth', 'repeat', 'rhythm'] as const;
/** stale: its "correct as of" day has passed. empty: a field most records like it have. leftover: open work linked to a finished record. */
export const KNOW = ['leftover', 'stale', 'link', 'duplicate', 'verify', 'near', 'similar', 'empty'] as const;
export type FactKind = (typeof NEXT)[number] | (typeof KNOW)[number];

/** Something the database already says about a record. Nothing here comes from the wording of its text. */
export interface Fact {
  /** Names the fact and what it rests on, so a dismissed one comes back only when that changes. */
  key: string;
  kind: FactKind;
  /** The other record it is about. Absent when it is about the open record itself. */
  record: LinkedRecord | null;
  /** The due date, or the day the record was last known to be right. */
  date?: string;
  /** The birthday or repeat as it is or would be stored. */
  value?: string;
  /** Why the words cannot simply be used, and the meanings to choose from. */
  ask?: RepeatQuestion;
  options?: RepeatFound['options'];
  /** The field to fill in, or the one that holds `date`. */
  field?: string;
  /** Records it was counted in: `n` of `of`. */
  n?: number;
  of?: number;
  /** For a rhythm: the days it was read from, with their records, and whether the next one has passed. */
  days?: { date: string; record: LinkedRecord }[];
  missed?: boolean;
  /** Whether the record is a task that can be marked as done. */
  task?: boolean;
  /** For links waiting for review: what a model said about them earlier. For a birthday: the line it was read from. For a repeat: what the new task would be called. */
  label?: string;
  reason?: string;
  /** For similar records: close in meaning, or sharing words. */
  via?: 'embedding' | 'text';
}

/** Questions the record's own facts give a reason for, worded in the language on screen. */
export type QuestionKind = 'open' | 'stale' | 'changed' | 'together';

export const ADVICE_DO = ['task', 'date', 'link', 'ask'] as const;
export const ADVICE_KINDS = ['old', 'missing', 'similar', 'conflict', 'people', 'decision'] as const;

/** One thing a model suggested. Lumen checked its form and its records; whether it is right is for the person to decide. */
export interface Advice {
  key: string;
  section: 'next' | 'know';
  kind: (typeof ADVICE_DO)[number] | (typeof ADVICE_KINDS)[number];
  text: string;
  why: string;
  /** The records it rests on, never empty. */
  basis: LinkedRecord[];
  /** The record to link. */
  target?: LinkedRecord;
  label?: string;
  due?: string;
}

export interface AdviceState {
  /** The model that would be asked, and where it runs. */
  model: FinderModel | null;
  /** Whether opening the record may ask now: background AI is on, today's limit is not reached and nothing current is kept. */
  auto: boolean;
  /** Today's limit is used up, so asking now goes over it. */
  over: boolean;
  working: boolean;
  /** Why the last request gave nothing usable. */
  error: string | null;
  /** The model that is reading the record now, or the one that failed. It can be one picked for that time only. */
  asked: FinderModel | null;
  /** old: the record changed after the model read it. Provider and place are not known for what older versions saved. */
  result: { model: string; provider?: string; place?: Place; at: number; old: boolean; items: Advice[]; questions: string[] } | null;
}

/** What stored data shows, the most pressing first. changed: by something other than the person. order: linked tasks are due after it. moved: put off again and again. wrapped: all linked tasks are done and it is still open. */
export const INSIGHTS = ['clash', 'changed', 'order', 'waiting', 'moved', 'wrapped', 'quiet'] as const;
/** How many show at once. The answer holds a few more, so that one being read is not pushed away by a stronger one. */
export const INSIGHTS_SHOWN = 3;
export type InsightKind = (typeof INSIGHTS)[number];

/** One thing an insight rests on, with the record that shows it. Null is the open record itself. */
export interface Evidence {
  record: LinkedRecord | null;
  /** When it was written down. */
  at?: number;
  /** The due date of the record. */
  date?: string;
  /** What a value was before and after a change. For a fact, `from` is since when it is true. */
  from?: string;
  to?: string;
  /** For a fact: what it says, where it came from and the name of that place. */
  value?: string;
  source?: FactSourceKind;
  title?: string;
  /** What made the change. */
  by?: 'app' | 'model' | 'import' | 'lumen';
}

/** Something that follows from stored dates, statuses, links and facts. Every number is counted by Lumen. */
export interface Insight {
  /** Names it for good. Nothing in it comes from the text of a record. */
  key: string;
  /** Names it as it is now, so one that was acted on comes back only when there is more to say. */
  state: string;
  kind: InsightKind;
  /** The linked record it is about. Null is the open record itself. */
  record: LinkedRecord | null;
  evidence: Evidence[];
  /** How many: values, tasks, moves, or days for waiting, silence and the time since a change. */
  n: number;
  /** For moves: how many days later it is now. For silence: the usual number of days between changes. */
  days?: number;
  date?: string;
  field?: string;
  /** The name of a fact, and the value of the status. */
  label?: string;
  value?: string;
  /** Lumen does not know what was before, so it may be longer. */
  least?: boolean;
  /** The status that would finish it. */
  finish?: string;
}

export interface Guidance {
  insights: Insight[];
  /** Insights that were dismissed for good and would show without that. */
  away: string[];
  /** What a model said when asked. Null for a finished record. */
  ai: AdviceState | null;
  /** Done, closed or archived: nothing is suggested for it. */
  finished: boolean;
  facts: Fact[];
  questions: QuestionKind[];
  /** The record and what it links to, for a question about it. */
  ids: string[];
}

export type Apply =
  | { do: 'task'; title: string; details?: string; due?: string; repeat?: string; keys?: string[] }
  /** Makes the next one of similar records, and lets it repeat. */
  | { do: 'again'; like: string; title: string; repeat: string; keys?: string[] }
  | { do: 'set'; record: string; field: string; value: string | boolean; keys?: string[] }
  | { do: 'link'; target: string; label?: string; keys?: string[] }
  /** Leaves one day of a repeat out, or puts it on another day. */
  | { do: 'repeat'; record: string; act: 'skip' | 'move'; at: string; to?: string; keys?: string[] }
  | { do: 'review'; key: string };

/** What taking an accepted action back needs. */
export type Undo =
  | { do: 'task'; task: string; link: string; /** The task stays, and only these values of it go. */ keep?: Keep; keys?: string[] }
  | { do: 'set'; record: string; version: number; expect: number; keys?: string[] }
  | { do: 'link'; link: string; revision: number; keys?: string[] }
  | { do: 'review'; key: string; undo: string[] };
