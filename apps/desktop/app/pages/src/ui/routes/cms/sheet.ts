import {
  type ContentOf,
  isPassing,
  type Kind,
  NotDone,
  readOne,
} from './calls';
import { keeper } from './keeper';
import { type Draft, isSame, type Kept, tidy } from './model';

export interface Sheet<K extends Kind> {
  id?: string;
  seen: number;
  draft: Draft<ContentOf<K>>;
  saved: Draft<ContentOf<K>>;
  failure?: NotDone;
  saving: boolean;
  /** The answer to the last save was lost, so nobody knows whether `saved` is still what is kept. */ unsure: boolean;
  /** Something typed can't be understood, such as half a number. All the rest is saved, and this waits for the person. */ held: boolean;
  /** Somebody is in a number field, and what stands there may be only its first digits. */ typing: boolean;
  /** One more when other text takes the place of the text shown. */ turn: number;
}
export interface Given<K extends Kind> {
  kind: K;
  first?: Kept<ContentOf<K>>;
  blank: Draft<ContentOf<K>>;
  parent: string | null;
  /** Whether there is enough to save it at all. */ ready: (
    draft: Draft<ContentOf<K>>,
    id?: string
  ) => boolean;
}
const draftOf = <Content>({
  title,
  content,
}: Draft<Content>): Draft<Content> => ({ title, content });

/** Whether something is still to be saved, or to be looked up: then nobody may read "Saved". */
export const isDirty = <K extends Kind>({ saved, draft, unsure }: Sheet<K>) =>
  unsure || !isSame(saved, draft);
/** Only a person can decide this, or make room. */
export const isStuck = <K extends Kind>({ failure }: Sheet<K>) =>
  failure !== undefined && !isPassing(failure);
/** The text was never the reason, and the reason may be gone since: somebody made room, for example. */
const mayBeOver = <K extends Kind>({ failure }: Sheet<K>) =>
  failure !== undefined &&
  ['full', 'disk-full', 'keychain'].includes(failure.why);

/**
 * Saves every sheet, and asks again until none waits: another one may have been opened meanwhile, or somebody went on
 * typing. The number of one that can't be left, or nothing.
 */
export async function saveAll(
  sheets: ReadonlyMap<
    number,
    { waits: () => boolean; flush: () => Promise<boolean> }
  >
) {
  for (;;) {
    const waiting = [...sheets].filter(([, sheet]) => sheet.waits());
    if (!waiting.length) return undefined;
    const done = await Promise.all(waiting.map(([, sheet]) => sheet.flush()));
    const stuck = waiting.find((_, index) => !done[index]);
    if (stuck) return stuck[0];
  }
}

/** One section or one piece of content while somebody writes it. It never writes over a change that it hasn't seen. */
export function openSheet<K extends Kind>(
  { kind, first, blank, parent, ready }: Given<K>,
  on: { change: (sheet: Sheet<K>) => void; saved: () => void }
) {
  type Mine = Draft<ContentOf<K>>;
  type Back = (draft: Mine) => Mine;
  const start = first ? draftOf(first) : blank;
  let now: Sheet<K> = {
    id: first?.id,
    seen: first?.changed_at ?? 0,
    draft: start,
    saved: start,
    saving: false,
    unsure: false,
    held: false,
    typing: false,
    turn: 0,
  };
  const holding = new Set<string>();
  /** The number fields that somebody is typing in, each with the way back to its value from before. */
  const typing = new Map<string, Back>();
  /** The same for "Discard changes": first digits may have been saved, when the app was about to close for example. */
  let undo = new Map<string, Back>();
  const without = (draft: Mine, ways: Map<string, Back>) =>
    [...ways.values()].reduce((text, back) => back(text), draft);
  let writing: Promise<void> | undefined;
  let isLeaving = false;
  const keep = keeper(kind, parent);
  const put = (change: Partial<Sheet<K>>) => {
    now = { ...now, ...change };
    on.change(now);
  };

  async function write(draft: Mine) {
    const { id, seen } = now;
    const during = new Map(typing);
    put({ saving: true });
    try {
      // Too little to save: then it only looks what became of the last one.
      const kept = await (ready(draft, id)
        ? keep.save(draft, id, seen)
        : keep.look(id, seen));
      // What was typed meanwhile waits for its own turn.
      put({
        ...(kept && { id: kept.id, seen: kept.changed_at, saved: kept.draft }),
        failure: undefined,
        saving: false,
        unsure: false,
      });
      undo = new Map(isDirty(now) ? [...during, ...typing] : typing);
      on.saved();
    } catch (error) {
      put({
        unsure: keep.isUnsure(),
        failure: error instanceof NotDone ? error : new NotDone('failed'),
        saving: false,
      });
    }
  }
  /**
   * By itself it saves everything but a number that is still being typed, and it doesn't try again without room. When
   * somebody leaves, or the app asks, it does.
   */
  async function save(byItself = false) {
    const wanted = () => (byItself ? without(now.draft, typing) : now.draft);
    const isDone = () => !now.unsure && isSame(now.saved, wanted());
    for (let turn = 0; turn < 4; turn++) {
      // Two may wait here at once, and only one of them writes next.
      while (writing) await writing;
      if (isDone()) return true;
      if (isStuck(now) && (byItself || !mayBeOver(now))) return false;
      if (!now.unsure && !ready(wanted(), now.id)) return false;
      writing = write(wanted()).finally(() => {
        writing = undefined;
      });
      await writing;
      if (now.failure) return false;
    }
    return isDone();
  }
  /** Saves all that waits. False when something could not be saved, or waits for the person. */
  const flush = async () => (await save()) && !now.held;
  function letGo() {
    holding.clear();
    typing.clear();
    return { held: false, typing: false };
  }
  return {
    now: () => now,
    flush,
    autosave: () => save(true),
    /** All is saved but the number that somebody is typing. */
    onlyTyping: () =>
      now.typing &&
      !now.unsure &&
      isSame(now.saved, without(now.draft, typing)),
    waits: () => isDirty(now) || writing !== undefined || now.held,
    /** Everything else is saved, so discarding takes away nothing but what isn't understood. */
    onlyHeld: () => now.held && !isDirty(now) && writing === undefined,
    /** Whether it can be left to save itself, as far as anybody can tell now. */
    canFinish: () =>
      !now.failure &&
      !now.held &&
      !isLeaving &&
      (!isDirty(now) || ready(now.draft, now.id)),
    /** A field says that what stands in it is not understood, or is again. */
    hold(field: string, on: boolean) {
      if (on) holding.add(field);
      else holding.delete(field);
      if (now.held !== holding.size > 0) put({ held: holding.size > 0 });
    },
    /** Somebody types a number: `back` puts the value from before into a text. Without it, the field was left. */
    type(field: string, back?: Back) {
      if (back) {
        if (!typing.has(field)) typing.set(field, back);
        if (!undo.has(field)) undo.set(field, back);
      } else {
        typing.delete(field);
        if (!isDirty(now)) undo.delete(field);
      }
      if (now.typing !== typing.size > 0) put({ typing: typing.size > 0 });
    },
    edit(change: (draft: Draft<ContentOf<K>>) => Draft<ContentOf<K>>) {
      if (isLeaving) return;
      // A refused change stays refused until somebody decides; any other failure is tried again with the next key.
      put({
        draft: change(now.draft),
        failure: ['changed', 'gone'].includes(now.failure?.why ?? '')
          ? now.failure
          : undefined,
      });
    },
    retry() {
      put({ failure: undefined });
      return flush();
    },
    /**
     * Back to what is kept. After a lost answer that can be the newer text, so it reads again; when it can't, the text
     * stays. False when it is in the trash and there is nothing left to show.
     */
    async discard() {
      while (writing) await writing;
      if (!now.unsure) {
        const isThere = now.failure?.why !== 'gone';
        keep.forget();
        put({
          ...letGo(),
          draft: without(now.saved, undo),
          failure: undefined,
          turn: now.turn + 1,
        });
        if (!isDirty(now)) undo.clear();
        return isThere;
      }
      let isThere = true;
      isLeaving = true;
      writing = keep
        .read(now.id)
        .then(
          (found) => {
            // Somebody else wrote since. Then no number from before goes over theirs.
            const isOther =
              found !== null &&
              !keep.isLast(found) &&
              !isSame(draftOf(found), tidy(now.saved));
            if (isOther) undo.clear();
            keep.forget();
            const text = found ? draftOf(found) : now.id ? now.saved : blank;
            isThere = found !== null || !now.id;
            put({
              ...(found && { id: found.id, seen: found.changed_at }),
              ...letGo(),
              draft: without(text, undo),
              saved: text,
              failure: undefined,
              unsure: false,
              turn: now.turn + 1,
            });
            if (!isDirty(now)) undo.clear();
          },
          (error) =>
            put({
              failure: error instanceof NotDone ? error : new NotDone('failed'),
            })
        )
        .finally(() => {
          writing = undefined;
          isLeaving = false;
        });
      await writing;
      return isThere;
    },
    /** What somebody else saved takes the place of the text here. False when it is gone. */
    async takeOther() {
      const other = now.id ? await readOne(kind, now.id) : null;
      if (!other) return false;
      keep.forget();
      undo.clear();
      put({
        ...letGo(),
        seen: other.changed_at,
        draft: draftOf(other),
        saved: draftOf(other),
        failure: undefined,
        unsure: false,
        turn: now.turn + 1,
      });
      return true;
    },
    /**
     * The section came back, and this with it. When what is kept is still the text it had here, what was typed goes on
     * from there; otherwise somebody else wrote, and the person decides. False when it could not be saved.
     */
    async resume() {
      const found = now.id ? await readOne(kind, now.id) : null;
      if (now.id && !found) return false;
      const isKnown = !found || isSame(draftOf(found), tidy(now.saved));
      put({
        ...(found && isKnown && { seen: found.changed_at }),
        failure: isKnown ? undefined : new NotDone('changed'),
      });
      return flush();
    },
    /** The text here becomes an item of its own, and the other one stays as it is. */
    keepAsCopy() {
      keep.forget();
      undo = new Map(typing);
      put({
        id: undefined,
        seen: 0,
        saved: blank,
        failure: undefined,
        unsure: false,
      });
      return flush();
    },
    /**
     * Into the trash with everything that was typed, so that "Undo" brings all of it back. False when something could not
     * be saved: then nothing is deleted. `erase` isn't asked for text that was never there.
     */
    async remove(erase: (id: string) => Promise<unknown>) {
      if (!(await flush())) return false;
      if (!now.id) return true;
      isLeaving = true;
      try {
        await erase(now.id);
      } finally {
        isLeaving = false;
      }
      return true;
    },
  };
}
