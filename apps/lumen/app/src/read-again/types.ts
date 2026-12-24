/** One file whose text was read by an older version of Lumen. */
export interface AgainFile {
  /** Where its original is: a file of a source, or an original that Lumen keeps. */
  id: string;
  name: string;
  /** The record that holds its text. */
  record: { id: string; collectionId: string };
  /** `pdf`: it has pages without text, which an older version could not read. */
  kind: 'word' | 'sheet' | 'mail' | 'pdf';
  /** Its text holds dates with a time zone, which older versions wrote and moved by it. So they are wrong for certain. */
  dates?: true;
  /** Undo cannot bring all of its old text back: a record, and so its history, holds only the beginning of a long one. */
  final?: true;
}

/** How many there are, and the first of them. */
export interface AgainList { n: number; files: AgainFile[] }
export interface AgainState {
  /** Comparing takes a moment for each file. Nothing is written while it goes on. */
  looking: boolean;
  /** Reading again would give another text. */
  differ: AgainList;
  /** It would, but the person changed the text, so it stays. */
  edited: AgainList;
  /** The original is gone or cannot be read, so nobody can tell. */
  away: AgainList;
  /** How many of those that differ cannot be undone, or only in part. */
  final: number;
  /** Files of paused sources, which are not opened. */
  paused: number;
}
/** Files that are read again with one request, so that the page can say how far it is. */
export const AGAIN_AT_ONCE = 20;

/** What takes one new text back: the version from before, and the one that must still be the newest. */
export interface AgainUndo { record: string; version: number; expect: number }
/** `more`: files that still wait. `failed`: its new text could not be stored, so it has the old one. `same`: its pages without text hold no words. */
export interface AgainDone { read: number; more: number; undo: AgainUndo[]; left: { name: string; why: 'edited' | 'away' | 'failed' | 'same' | 'cloud' }[] }
