/**
 * What a finding is. rhythm: the same names on the same days of the week. change: a series that moved to another level.
 * outlier: one value far from all others. gap: a day or number missing in a regular series. twice: a number that should be
 * there once. missing: in one list and not in the other that has nearly all the rest. shared: a rare name or code in files that do not mention each other. conflict: two values for one thing.
 * due: entries of a dataset with a day in the next week by which they are due. open: entries whose status says they are not finished.
 * times: one day with other times in two files. empty: a cell left open that is filled elsewhere. unanswered: a question in a chat without an answer.
 */
export const FINDINGS = ['rhythm', 'change', 'outlier', 'gap', 'twice', 'missing', 'shared', 'conflict', 'times', 'empty', 'unanswered', 'due', 'open'] as const;
export type FindingKind = (typeof FINDINGS)[number];

/** A line of a record, as it is written there. */
export interface Quote { record: string; text: string }

/** Something that stands out, found by counting and matching alone. Every value in it comes from the records. */
export interface Finding {
  kind: FindingKind;
  /** How unlikely it is by chance: larger is less likely. Comparable between kinds, but no probability. */
  score: number;
  records: string[];
  /** Whom or what it is about, as written. */
  who: string[];
  /** What was counted, such as the name of a column. */
  what?: string;
  /** Values for the sentence, as written or counted. */
  values: Record<string, string | number>;
  days: string[];
  quotes: Quote[];
  /** Records that may explain it: they mention the same rare name or code, or the same day. */
  near: string[];
  /** False when only a reader can tell whether it is a finding. Then it is never shown without a model. */
  sure: boolean;
  /** One of its records holds only the first part of a long file. */
  part?: true;
}

/** A question as it is shown. `from` are the ids of the records it was made from, `names` the titles of the first few, `files` whether all are files. */
export interface DataQuestion { id: string; text: string; from: string[]; files: boolean; names: string[]; /** Read from the first part of a long file. */ part?: true; /** A model wrote it. Without this Lumen did. */ worded?: true }
/** One stop of the walk through the data: a kind of finding, a question about it, and the lines it was seen in. */
export interface TourStop { kind: FindingKind; question: DataQuestion; lines: { record: string; collection: string; title: string; text: string }[] }
/** now: what the next days hold. */
export type QuestionRole = 'overview' | 'now' | 'surprise' | 'next';
