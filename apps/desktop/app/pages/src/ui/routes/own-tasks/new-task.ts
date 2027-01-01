import { dueAt } from '../../../../../src/page/dates';
import { Adder, BLANK, type Draft } from './adder';
import type { Added, List, Place } from './calls';
import { firstList } from './rows';
import { tooMuch } from './task-saver';

export interface NewTaskState {
  draft: Draft;
  /** Why it is not there, or not surely. Undefined if nothing went wrong. */
  failure: unknown;
  isAdding: boolean;
}

/** The list that it goes to: the chosen one, else the one where it was begun. */
export const goesTo = (
  { list, begun }: Draft,
  lists: readonly List[],
  shown?: string
): string | undefined =>
  [list, begun, shown].find((id) => lists.some((one) => one.id === id)) ??
  firstList(lists)?.id;

/**
 * The new task that is being written. It belongs to the page and not to its
 * field, which is gone while the trash or what is done is shown. So it can be
 * added from everywhere, and a second try still knows the first one.
 */
export class NewTask {
  #state: NewTaskState = { draft: BLANK, failure: undefined, isAdding: false };
  #running: Promise<boolean> | null = null;
  readonly #hears = new Set<() => void>();
  constructor(private readonly adder: Adder = new Adder()) {}

  readonly state = (): NewTaskState => this.#state;
  readonly follow = (hears: () => void): (() => void) => {
    this.#hears.add(hears);
    return () => void this.#hears.delete(hears);
  };
  #set(part: Partial<NewTaskState>) {
    this.#state = { ...this.#state, ...part };
    for (const hears of this.#hears) hears();
  }

  get isWaiting(): boolean {
    return this.#state.isAdding || this.#state.draft.name.trim() !== '';
  }

  /** `at` is the list that it would go to now. */
  write(part: Partial<Draft>, at?: string): void {
    // What is on its way can't be changed any more.
    if (this.#state.isAdding) return;
    const { draft } = this.#state;
    const next = { ...draft, begun: draft.begun ?? at ?? null, ...part };
    // An empty field ends it. What comes next is another task.
    if (next.name.trim() === '') {
      next.begun = null;
      if (draft.name.trim() !== '') this.adder.renew();
    }
    this.#set({ draft: next, failure: undefined });
  }

  /**
   * Adds what stands there. True if nothing is left to add. Whoever asks while
   * it is on its way gets the same answer.
   */
  add(to: {
    place: Place;
    /** Undefined: nobody knows them now, such as while the app is locked. */
    lists: readonly List[] | undefined;
    shown?: string;
    added: (task: Added) => void;
  }): Promise<boolean> {
    this.#running ??= this.#send(to).finally(() => {
      this.#running = null;
    });
    return this.#running;
  }
  async #send({
    place,
    lists,
    shown,
    added,
  }: Parameters<NewTask['add']>[0]): Promise<boolean> {
    const { draft } = this.#state;
    if (!draft.name.trim()) return true;
    if (!lists || tooMuch('name', draft.name) > 0) return false;
    this.#set({ isAdding: true, failure: undefined });
    try {
      const fields = {
        ...{ name: draft.name, description: '' },
        // Before the first entry there is no list. The app then makes them.
        list:
          draft.parent === null
            ? (goesTo(draft, lists, shown) ?? null)
            : draft.list,
        ...{ priority: draft.priority, start: null },
        end: draft.due ? dueAt(draft.due, '') : null,
      };
      const task = await this.adder.add(place, fields, draft.parent);
      this.#set({ draft: BLANK, isAdding: false });
      added(task);
      return true;
    } catch (error) {
      const failure = error ?? new Error('not added');
      this.#set({ failure, isAdding: false });
      return false;
    }
  }
}
