import { queryOptions } from '@tanstack/react-query';
import { call } from '../../this-mac';

export type Why =
  | 'not-allowed'
  /** The app refuses the ID: the note is in the trash, or gone for good. */
  | 'deleted'
  | 'full'
  | 'disk-full'
  | 'keychain'
  | 'changed'
  | 'unknown'
  | 'failed';
/** Why the app did not do it, in its own words. */
export class NotDone extends Error {
  constructor(readonly why: Why) {
    super(why);
  }
}

/** A note as the app keeps it. `content` is the JSON of the web's editor. */
export interface Note {
  id: string;
  title: string;
  content: string;
  archived: number;
  changed_at: number;
  /** Set while it is in the trash. */
  deleted_at: number | null;
}
/** A row of the list. Without a title, `name` is the first line. */
export interface Row {
  id: string;
  name: string;
  line: string;
  archived: number;
  changed_at: number;
}
type Found = Pick<Row, 'id' | 'name' | 'line'>;

/** Notes are kept by the app itself, on this Mac. Nothing here goes to the engine or the internet. */
async function ask<Value>(name: string, value: object = {}): Promise<Value> {
  const answer = await call(name, value).catch(() => ({
    ok: false as const,
    why: 'failed' as const,
  }));
  if (answer.ok) return answer.value as Value;
  const isGone =
    answer.why === 'not-allowed' && 'field' in answer && answer.field === 'id';
  throw new NotDone(isGone ? 'deleted' : answer.why);
}

const kind = 'note';
/** The app answers with this many at most. */
export const MOST = 2_000;
export const MOST_FOUND = 50;
export const notesKey = ['this-mac', 'notes'] as const;
/** While the app is locked it answers nothing. The list asks again by itself until it does. */
const whileRefused = ({ state }: { state: { status: string } }) =>
  state.status === 'error' ? 5_000 : false;
export const notesQuery = queryOptions({
  refetchInterval: whileRefused,
  queryKey: [...notesKey, 'all'],
  queryFn: () => ask<Row[]>('notes'),
});
export const foundQuery = (typed: string) =>
  queryOptions({
    queryKey: [...notesKey, 'found', typed],
    enabled: typed !== '',
    refetchInterval: whileRefused,
    queryFn: async ({ signal }) => {
      // The app gives up a search when another one begins. That is no answer, so nothing may be kept as "none".
      for (;;) {
        const found = await ask<Found[] | null>('find', { kind, typed });
        if (found) return found;
        signal.throwIfAborted();
      }
    },
  });
/** The app also reads what is in the trash, but there a note is neither shown nor written. */
export async function readNote(id: string): Promise<Note | null> {
  const note = await ask<Note | null>('read', { kind, id });
  return note?.deleted_at === null ? note : null;
}
/** The page chooses the ID, so a note is added only once even if the answer got lost. */
export const addNote = (id: string, fields: Pick<Note, 'title' | 'content'>) =>
  ask<Note>('add', { kind, id, fields: { ...fields, archived: 0 } });
export const changeNote = (
  id: string,
  fields: Partial<Pick<Note, 'title' | 'content' | 'archived'>>
) => ask<Note>('change', { kind, id, fields });
export const removeNote = (id: string) => ask<unknown>('remove', { kind, id });
export const bringNoteBack = (id: string) =>
  ask<unknown>('bringBack', { kind, id });
