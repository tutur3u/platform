import type { LinkedRecord } from '../db/links';
import type { Filters } from '../ui/lib/explorer-query';

/** Whether questions from the small window use the page behind it. On until the person turns it off. */
export const PAGE_SETTING = 'chat.page';
/** The most ids one page can send. */
export const PAGE_IDS = 200;
/** The most records that go along because they are linked to the one a question is about. */
export const PAGE_LINKED = 6;
/** The longest text of a filter, and the longest id. */
export const PAGE_TEXT = 200;
export const PAGE_ID = 160;
/** The most files with one question. */
export const PAGE_FILES = 5;
/** The most fields a list can be filtered by, and what the key of one looks like. */
export const PAGE_FIELDS = 40;
export const PAGE_KEY = /^[a-z_][a-z0-9_]{0,40}$/;

/** What a dataset's page is narrowed to. */
export interface PageFilters {
  q?: string; f?: Filters; tag?: string; status?: 'open' | 'overdue' | 'done';
  /** A search was longer than fits and is only its start. */
  cut?: true;
}
/**
 * What the person has in front of them: ids, a dataset and filter values, never a text or a name. The server looks
 * everything up itself. Without `dataset` it is the list of all records, which only says something when it is narrowed.
 */
export type PageRef =
  | { kind: 'record'; id: string }
  /** Ticked in a list. `of` is how many those are when there are more than fit. */
  | { kind: 'selected'; ids: string[]; of?: number }
  /** In focus on the graph. */
  | { kind: 'focus'; ids: string[]; of?: number }
  /** Files that were put into this question. They are the question's own, so the switch for pages does not turn them off. */
  | { kind: 'files'; ids: string[] }
  /** The calendar, from the first to the last day it shows. */
  | { kind: 'calendar'; from: string; to: string }
  | ({ kind: 'dataset'; dataset?: string } & PageFilters);

/** Kept with an answer, without names: those are read when it is shown. */
export interface PageNote {
  kind: PageRef['kind'];
  dataset?: string;
  narrowed?: boolean;
  /** The list was searched for a text that had to be shortened. */
  cut?: boolean;
  /** Records of the page the model was given, whether they came through the page or the question found them as well. */
  records: string[];
  /** Records linked to the one that was open, which went along because of that. */
  linked?: string[];
  /** Files of which only a part was sent, because they are long. */
  parts?: string[];
  /** Files of which the model got the picture itself. */
  seen?: string[];
  /** Files the model got as they are, such as a PDF with its pictures. */
  whole?: string[];
  /** How many of both were deleted for good since. Nothing else of those is kept. */
  erased?: { records?: number; linked?: number };
  /** Records the page held. */
  total: number;
  /** Why others were not used, by how many. */
  left?: { gone?: number; scope?: number; organization?: number };
  /**
   * The page as it was sent, so that trying the question again reads the same page as it is then. The words a list was
   * filtered by are the person's own like those of the question, and they stay and go with the chat in the same way.
   */
  asked?: PageRef;
  /** Of files: when the question came, before its answer was written. */
  time?: number;
  /** The page is what the person tagged for the question, which is not asked again without it. */
  tagged?: true;
  /** The answer was written again without the page: the setting is off, or what the page was is no longer known. */
  skipped?: 'off' | 'lost';
}

/** The same with names, as far as they still exist. */
export interface PageUsed extends Omit<PageNote, 'records' | 'linked' | 'erased' | 'asked'> {
  /** The days of a calendar. */
  period?: { from: string; to: string };
  records: LinkedRecord[];
  /** How many it used that no longer exist. */
  deleted: number;
  linked?: LinkedRecord[];
  linkedDeleted?: number;
}
