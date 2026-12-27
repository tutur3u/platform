import { queryOptions } from '@tanstack/react-query';
import { call } from '../../this-mac';
import {
  type Draft,
  type EntryContent,
  type Kept,
  type Row,
  type SectionContent,
  tidy,
} from './model';

export type Why =
  | 'not-allowed'
  | 'full'
  | 'disk-full'
  | 'keychain'
  | 'changed'
  | 'unknown'
  | 'failed'
  | /** It, or its section, is in the trash. */ 'gone';
/** Why the app did not do it, in its own words. */
export class NotDone extends Error {
  constructor(readonly why: Why) {
    super(why);
  }
}

/** It may work by itself later: the app was locked, for example. After `unknown` it may even be saved. */
export const isPassing = (error: unknown) =>
  !(error instanceof NotDone) ||
  error.why === 'failed' ||
  error.why === 'unknown';

/** Everything of the CMS is kept by the app itself, on this Mac. Nothing here goes to the internet, and there is no call that publishes. */
async function ask<Value>(name: string, value: object = {}): Promise<Value> {
  const answer = await call(name, value);
  if (answer.ok) return answer.value as Value;
  throw new NotDone(
    answer.why === 'not-allowed' &&
      (answer.field === 'id' || answer.field === 'parent')
      ? 'gone'
      : answer.why
  );
}

export type Kind = 'cms-collection' | 'cms-entry';
export type ContentOf<K extends Kind> = K extends 'cms-collection'
  ? SectionContent
  : EntryContent;
/** The app answers with this many at most. */
export const MOST = 2_000;
export const cmsKey = ['this-mac', 'cms'] as const;
export const sectionsQuery = queryOptions({
  queryKey: [...cmsKey, 'sections'],
  queryFn: () => ask<Row[]>('cmsCollections'),
});
/** Those of all sections, the one changed last first. */
export const entriesQuery = queryOptions({
  queryKey: [...cmsKey, 'entries'],
  queryFn: () => ask<Row[]>('cmsEntries'),
});

type Answered = Omit<Kept<unknown>, 'content'> & { content: unknown };
/** The app keeps the content as text. */
const opened = <K extends Kind>({
  id,
  title,
  parent,
  changed_at,
  content,
}: Answered) =>
  ({
    id,
    title,
    parent,
    changed_at,
    content: typeof content === 'string' ? JSON.parse(content) : content,
  }) as Kept<ContentOf<K>>;

export async function readOne<K extends Kind>(kind: K, id: string) {
  const found = await ask<(Answered & { deleted_at: number | null }) | null>(
    'read',
    { kind, id }
  );
  // What is in the trash can still be read, but here it is gone.
  return found && found.deleted_at === null ? opened<K>(found) : null;
}
export const sectionQuery = (id: string) =>
  queryOptions({
    queryKey: [...cmsKey, 'section', id],
    queryFn: () => readOne('cms-collection', id),
  });
/** What was sent is what is kept, so a save answers without the content. */
export type Saved = Pick<Kept<unknown>, 'id' | 'changed_at'>;
const savedAs = ({ id, changed_at }: Saved): Saved => ({ id, changed_at });
export const addOne = async <K extends Kind>(
  kind: K,
  draft: Draft<ContentOf<K>>,
  parent: string | null,
  id: string
) =>
  savedAs(
    await ask<Saved>('add', {
      kind,
      id,
      fields: { ...tidy(draft), parent, position: 0, archived: 0 },
    })
  );
/** Refused if somebody changed it since `seen`, in another window for example. */
export const changeOne = async <K extends Kind>(
  kind: K,
  id: string,
  draft: Draft<ContentOf<K>>,
  seen: number
) =>
  savedAs(
    await ask<Saved>('changeSeen', { kind, id, seen, fields: tidy(draft) })
  );
export const removeOne = (kind: Kind, id: string) =>
  ask<unknown>('remove', { kind, id });
export const bringBack = (kind: Kind, id: string) =>
  ask<unknown>('bringBack', { kind, id });
