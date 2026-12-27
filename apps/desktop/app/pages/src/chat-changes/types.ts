import type { LinkedRecord } from '../db/links';
import type { Field, RecordData, RecordValue } from '../domain/fields';
import type { PlanView } from '../plan-card/types';

/** The setting that lets a chat change records. On unless it says false. */
export const CHANGES_SETTING = 'chat.changes';

export interface FieldValue { key: string; before: RecordValue; after: RecordValue }

/** One write. Everything in it was checked against the dataset before it was stored. */
export type ChangeOp =
  | { op: 'set'; recordId: string; fields: FieldValue[] }
  | { op: 'link'; sourceId: string; targetId: string; label: string }
  /** `about` is a record the new one is connected with. */
  | { op: 'create'; collectionId: string; data: RecordData; about?: string };

/** What a person should know before they press Save. */
export type AskReason =
  /** Said with a doubt, about later, or as what someone else says. */
  | 'unsure'
  /** Nobody with this name is in the records yet. */
  | 'new'
  /** The record belongs to another organization than the one the message names. */
  | 'elsewhere'
  /** It goes to a dataset this chat is not about. */
  | 'outside'
  /** The message was pasted, dictated or filled in, at least in part. */
  | 'pasted'
  /** The entry was added by now, so only what it does not say yet is left. */
  | 'there'
  /** The day was not clear, so none is set. */
  | 'day'
  /** The name stands in the sentence before, or the day is one of something of it. */
  | 'about';

/** A card waits until somebody presses a button on it. Nothing else changes it. */
export type ChangeStatus = 'open' | 'accepted' | 'skipped' | 'undone';

export interface ChangePayload {
  ops: ChangeOp[];
  reason?: AskReason;
  /**
   * The name fits several records, or none exactly, so the person picks. `ops` then holds ASKED in place of the record, and
   * `before` what each of them says now, by record and field. `more` counts those that a card has no room for, and `others`
   * are people of that name who cannot be picked, because their record has no such field.
   */
  ask?: { name: string; options: string[]; before?: Record<string, Record<string, RecordValue>>; more?: number; others?: string[] };
  /** The day can be read in two ways, so the person picks one. `ops` then holds no new value, and each option all of its fields. */
  days?: { said: string; options: FieldValue[][] };
}
/** Stands in `ops` for the record the person has not picked yet. */
export const ASKED = '?';

/** The values for one of the records a person can pick, each with what it replaces there. */
export const forOne = (fields: readonly FieldValue[], ask: ChangePayload['ask'], id: string): FieldValue[] =>
  ask ? fields.map((field) => ({ ...field, before: ask.before?.[id]?.[field.key] ?? null })) : [...fields];

export interface ReplacedFact { id: string; updatedAt: number }
export type MadeOp =
  | { op: 'set'; recordId: string; version: number; previous: number; /** What really changed. */ fields: FieldValue[]; facts: { made: ReplacedFact; before: ReplacedFact | null }[] }
  | { op: 'link'; id: string; updatedAt: number }
  | { op: 'create'; recordId: string; version: number };

export interface ChangeResult {
  made: MadeOp[];
  /** Everything was as said already, so nothing was written. */
  same?: true;
  /** Nobody pressed Save. Lumen saved it because it was small and certain. */
  atOnce?: true;
  /** Undo left these new entries, because somebody had added something to them. */
  kept?: string[];
  /** Older connections the person ended from the card. */
  ended?: { id: string; updatedAt: number }[];
  /** For the record's history and for deleting for good, which look for these ids. */
  records?: string[];
  relationships?: string[];
  relationshipRevisions?: { id: string; label: string; updatedAt: number }[];
}

/** An older connection that says the opposite of the change, such as the former employer. */
export interface OldConnection { id: string; updatedAt: number; label: string; record: LinkedRecord; ended: boolean }

export interface ChangeItem {
  id: string;
  threadId: string;
  /** The message it came from. */
  turnId: string;
  status: ChangeStatus;
  ops: ChangeOp[];
  reason: AskReason | null;
  ask: ChangePayload['ask'] | null;
  days: ChangePayload['days'] | null;
  /** Records it names, as they are now. Null for one that is gone. */
  records: Record<string, LinkedRecord | null>;
  /** What tells records of one name apart, by record. */
  hints: Record<string, string>;
  /** When each record that can be picked was added, for those that nothing else tells apart. */
  added: Record<string, number>;
  /** The fields of its datasets. */
  fields: Record<string, Field[]>;
  /** The record to open. */
  open: LinkedRecord | null;
  same: boolean;
  /** It was saved without a press. */
  atOnce?: true;
  /** It was undone, and its new entry stays with what was added to it. */
  kept?: true;
  /** Saving it finishes a task that repeats, which then goes on to its next day. */
  repeats: boolean;
  /** A record or field it needs is gone, has another name now or is no longer part of this chat, so it cannot be saved. */
  stale: boolean;
  old: OldConnection[];
  /** Goes up with every change of the item. Each press sends it back, so that it counts only for what was on screen. */
  updatedAt: number;
}

/** What is said about a message when there is no change to show. */
export type ChangeNote =
  /** It says something about the person, which stands in My profile. */
  | 'self'
  /** It says what the records say already. */
  | 'there'
  /** A yes to an answer that offered a change. An answer cannot make one. */
  | 'nothing'
  /** A yes while a card waits above. Only its button saves it. */
  | 'waiting'
  /** It seems to be about a change, and the cost limit of the day kept Lumen from looking for it: it is reached, or nobody knows what the model costs. */
  | 'limit'
  /** The answer says that it changed something. It did not. */
  | 'claim';

export interface ThreadChanges {
  on: boolean;
  items: ChangeItem[];
  /** Plans of several steps. */
  plans: PlanView[];
  notes: Record<string, ChangeNote>;
  /** Messages that are still being read. */
  reading: string[];
}

/** What was done, for the activity log. Only the ones of `chat.change` and `chat.link` wrote something in the records. */
export type ChangeDone = 'chat.card.opened' | 'chat.card.away' | 'chat.card.shown' | 'chat.card.updated' | 'chat.change.saved' | 'chat.change.undone' | 'chat.link.ended' | 'chat.link.restored';
export type TellDone = (action: ChangeDone, id: string) => void;

/** What a button in an answer asks for. */
export type DirectChange =
  | { do: 'connect'; from: string; to: string; label?: string }
  | { do: 'task'; title: string; due?: string; about?: string };
