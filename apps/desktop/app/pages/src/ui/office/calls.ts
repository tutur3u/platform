import { queryOptions } from '@tanstack/react-query';
import { call } from '../this-mac';
import { asKept, type Opened } from './forms';
import { type Keeper, NotKept, type Why } from './saver';

export type Kind = 'sheet' | 'slides' | 'board' | 'doc' | 'vision';
export interface Row {
  id: string;
  title: string;
  line: string;
  parent: string | null;
  position: number;
  archived: number;
  changed_at: number;
}

/** One of these apps: how the store calls it, and how its content is written. */
export interface ItemApp<Content> {
  /** Its address, and the start of its words. */
  app: 'sheets' | 'slides' | 'whiteboards' | 'docs' | 'vision';
  kind: Kind;
  list: 'sheets' | 'presentations' | 'boards' | 'docs' | 'vision.boards';
  /** As in the web app, so that a title fits there too. */
  longestTitle: number;
  open(text: string): Opened<Content>;
  write(content: Content): string;
  same(a: Content, b: Content): boolean;
  /** Equal for two contents that the store would keep as the same. */
  mark(content: Content): string;
  isBlank(content: Content): boolean;
}

export async function ask<Value>(name: string, values: object = {}): Promise<Value> {
  const answer = await call(name, values);
  if (answer.ok) return answer.value as Value;
  const { why, field } = answer as { why: string; field?: string };
  throw new NotKept(why as Why, field);
}

/** Vision boards have a file of their own, and so their calls have names of their own. */
const askFor = <Value>(kind: Kind, name: string, values: object) =>
  kind === 'vision'
    ? ask<Value>(`vision.${name}`, values)
    : ask<Value>(name, { kind, ...values });

export const itemsKey = (kind: Kind) => ['this-mac', kind] as const;
export const itemsQuery = (
  { kind, list }: Pick<ItemApp<never>, 'kind' | 'list'>,
  typed: string
) =>
  queryOptions({
    queryKey: [...itemsKey(kind), typed],
    queryFn: async ({ signal }) => {
      if (!typed) return ask<Row[]>(list);
      // The app gives up a search when another one begins. That is no answer, so it must not look like "nothing found".
      for (;;) {
        const found = await askFor<
          { id: string; name: string; line?: string }[] | null
        >(kind, 'find', { typed });
        if (found)
          return found.map(({ id, name, line }) => ({
            id,
            title: name,
            line: line ?? '',
          }));
        signal.throwIfAborted();
      }
    },
  });

export const readItem = (kind: Kind, id: string) =>
  askFor<{
    id: string;
    title: string;
    content: string;
    parent: string | null;
    changed_at: number;
    deleted_at?: number | null;
  } | null>(kind, 'read', { id });
/** Answers how many went into the trash along with it. */
export const removeItem = (kind: Kind, id: string) =>
  askFor<number>(kind, 'remove', { id });
export const bringItemBack = (kind: Kind, id: string) =>
  askFor<unknown>(kind, 'bringBack', { id });

/**
 * The ID of one that was sent without an answer, by the page it goes into. The list can close between two tries, so
 * it is kept here.
 */
const sentInside = new Map<string, string>();
/** Adds an empty one inside another, and gives its ID. After a lost answer the next try finds the one from before. */
export async function addInside(
  kind: Kind,
  parent: string,
  content: string
): Promise<string> {
  const fields = { title: '', content, parent, position: 0, archived: 0 };
  for (;;) {
    const before = sentInside.get(parent);
    const id = before ?? crypto.randomUUID();
    const isAnswered = () => {
      if (sentInside.get(parent) === id) sentInside.delete(parent);
    };
    sentInside.set(parent, id);
    try {
      const { created_at, changed_at } = await ask<
        Record<'created_at' | 'changed_at', number>
      >('add', { kind, id, fields });
      isAnswered();
      // Somebody has written in the one from before, or moved it. So another one is meant.
      if (!before || created_at === changed_at) return id;
    } catch (error) {
      const isGone =
        error instanceof NotKept &&
        error.why === 'not-allowed' &&
        error.field === 'id';
      if (!before || !isGone) throw error;
      // The one from before is in the trash.
      isAnswered();
    }
  }
}
/** Refused if it was changed since the list was read. */
export const moveItem = (
  kind: Kind,
  id: string,
  parent: string | null,
  seen: number
) => ask<unknown>('changeSeen', { kind, id, fields: { parent }, seen });

/** `item` is missing for a new one. */
export function keeperOf<Content>(
  { kind, open, write, same, mark, isBlank }: ItemApp<Content>,
  item?: { id: string; parent: string | null }
): Keeper<Content> {
  /** The one that is open, and the page it lies in. */
  let last = item;
  /** One that is added while another is open takes its place, so it goes into the same page. */
  const parentNow = async () => {
    if (!last) return null;
    // It may have been moved since it was opened. The store answers for one in the trash as well.
    const row = await readItem(kind, last.id);
    return row ? row.parent : last.parent;
  };
  return {
    same,
    alike: (a, b) =>
      asKept(a.title) === asKept(b.title) &&
      mark(a.content) === mark(b.content),
    isBlank: ({ title, content }) => !title.trim() && isBlank(content),
    async add(id, { title, content }) {
      const fields = { title, content: write(content) };
      const send = (parent: string | null) =>
        askFor<{ created_at: number; parent: string | null }>(kind, 'add', {
          id,
          fields:
            kind === 'vision'
              ? fields
              : { ...fields, position: 0, parent, archived: 0 },
        });
      const parent = await parentNow();
      const added = await send(parent).catch((error: unknown) => {
        // That page is gone, so this one goes to the top.
        if (parent && error instanceof NotKept && error.field === 'parent')
          return send(null);
        throw error;
      });
      last = { id, parent: added.parent };
      // The number it was added with. After a lost answer the item may be there and changed again since then.
      return added.created_at;
    },
    async change(id, { title, content }, seen) {
      const fields = {
        ...(title !== undefined && { title }),
        ...(content !== undefined && { content: write(content) }),
      };
      const { changed_at } = await askFor<{ changed_at: number }>(
        kind,
        'changeSeen',
        { id, fields, seen }
      );
      return changed_at;
    },
    async read(id) {
      const item = await readItem(kind, id);
      if (!item || item.deleted_at) return null;
      const opened = open(item.content);
      return {
        seen: item.changed_at,
        draft:
          opened.is === 'good'
            ? { title: item.title, content: opened.content }
            : undefined,
      };
    },
  };
}
