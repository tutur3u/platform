import type { ChatTag } from './types';

/** The most tags of one question. */
export const TAGS_MOST = 20;
/** The most records of a tagged dataset that go along. */
export const DATASET_SENT = 20;

/** A tag as it is sent. `at` is where its words stand in the question, the @ first; without it the tag only stands above the box. */
export type SentTag = ChatTag & { at?: [start: number, end: number];
  /** The box said that this one is outside of what the chat is limited to. Without it nothing from outside goes along. */
  outside?: true };

/** gone: deleted, or never there. changed: changed or deleted while its question was prepared. scope: an earlier chat, in a chat that is only about some records. room: nothing of it fits. empty: an earlier chat with nothing in it that may be read. */
export type TagLeft = 'gone' | 'changed' | 'scope' | 'room' | 'empty';

/** Kept with an answer: what was tagged, by id, and what of it the model got. Names are read when it is shown. */
export interface TagNote {
  type: ChatTag['type'];
  /** Missing once the record was deleted for good. */
  id?: string;
  at?: [start: number, end: number];
  /**
   * It was outside of what the chat was limited to when it was sent, and the box had said so. Only then may this chat read it
   * outside, and only as long as the limits stay the same: `limits` stands for them. `dataset` is where a record was.
   */
  outside?: { limits: string; dataset?: string };
  /** Of a chat: it was limited to some records, or rested on one that was. */
  limited?: true;
  /** Of a dataset: the records that went along, and how many it had. */
  records?: string[];
  total?: number;
  /** It was too long to go along whole. */
  part?: true;
  /** Why it can't go along. Then the question is not sent, so this is never kept. */
  left?: TagLeft;
}

/** The same with the name it has now. Without one it does not exist any more. */
export interface TagUsed extends Omit<TagNote, 'records' | 'left' | 'outside' | 'limited'> {
  title?: string;
  /** Of a record: its dataset. */
  collectionId?: string;
  /** Of a dataset: how many of its records went along. */
  sent?: number;
  /** It is outside of what the chat is limited to by now, and nobody chose it for these limits, so it does not go along any more. */
  ended?: true;
}
