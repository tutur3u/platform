import { watchDraft } from '../../../../../src/page/draft';
import {
  addOne,
  changeOne,
  type ContentOf,
  isPassing,
  type Kind,
  readOne,
  type Saved,
} from './calls';
import { type Draft, isSame, tidy } from './model';

/** What is kept now: `draft` may be older than the one that was sent. Then the rest is still to be saved. */
export interface Outcome<Content> extends Saved {
  draft: Draft<Content>;
}
/** No entry was ever changed then, so the app refuses the next change until the person has seen the other text. */
const NOT_SEEN = 0;

/**
 * Saves one section or one piece of content. When the answer to a save was lost, for example because the app was locked
 * just then, the next one looks first. So nothing is made twice, and an own change isn't taken for somebody else's.
 */
export function keeper<K extends Kind>(kind: K, parent: string | null) {
  type Mine = Draft<ContentOf<K>>;
  /** The ID that a new one gets. It stays the same until it is really there. */
  let own = crypto.randomUUID();
  let unsure: Mine | undefined;
  const isMine = (found: Mine, mine: Mine) =>
    isSame({ title: found.title, content: found.content }, tidy(mine));
  /** Another text begins, so an earlier save is no longer looked for. */
  function forget() {
    own = crypto.randomUUID();
    unsure = undefined;
  }
  /** What became of the save whose answer was lost. Null when it was not kept, or when somebody else wrote since. */
  async function look(
    id?: string,
    seen = NOT_SEEN
  ): Promise<Outcome<ContentOf<K>> | null> {
    if (!unsure) return null;
    const before = unsure;
    const found = await readOne(kind, id ?? own);
    const mine = found !== null && isMine(found, before);
    if (!found || (id && !(mine && found.changed_at !== seen))) return null;
    forget();
    return {
      id: found.id,
      changed_at: mine ? found.changed_at : NOT_SEEN,
      draft: before,
    };
  }
  return {
    look,
    /** Whether the answer to the last save was lost, so that nobody knows what is kept. */
    isUnsure: () => unsure !== undefined,
    /** Whether this is the text of the save whose answer was lost. */
    isLast: (found: Mine) => unsure !== undefined && isMine(found, unsure),
    /** What is kept now, also when it is a new one whose answer was lost. */
    read: (id?: string) => readOne(kind, id ?? own),
    async save(
      draft: Mine,
      id?: string,
      seen = NOT_SEEN
    ): Promise<Outcome<ContentOf<K>>> {
      const found = await look(id, seen);
      if (found) return found;
      try {
        const saved = id
          ? await changeOne(kind, id, draft, seen)
          : await addOne(kind, draft, parent, own);
        forget();
        return { ...saved, draft };
      } catch (error) {
        unsure = isPassing(error) ? draft : undefined;
        throw error;
      }
    },
    forget,
  };
}

/** Makes one section for each time the dialog is open. A try that was given up is never looked for again. */
export function maker() {
  const begin = () => ({
    revision: 0,
    keep: keeper('cms-collection', null),
    made: undefined as Outcome<ContentOf<'cms-collection'>> | undefined,
  });
  let now = begin();
  return {
    /** Null when it was given up meanwhile. */
    async make(
      draft: Draft<ContentOf<'cms-collection'>>
    ): Promise<Saved | null> {
      const mine = now;
      mine.revision++;
      const current = watchDraft(
        () => now,
        () => mine.revision
      );
      try {
        mine.made = await mine.keep.save(
          draft,
          mine.made?.id,
          mine.made?.changed_at
        );
        // An earlier try of the same dialog was kept after all, with another name.
        if (!isSame(mine.made.draft, draft) && current())
          mine.made = await mine.keep.save(
            draft,
            mine.made.id,
            mine.made.changed_at
          );
        return current() ? mine.made : null;
      } catch (error) {
        if (current()) throw error;
        return null;
      }
    },
    giveUp() {
      now = begin();
    },
  };
}
