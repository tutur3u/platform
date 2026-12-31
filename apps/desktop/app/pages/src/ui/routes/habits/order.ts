import { useCallback, useLayoutEffect, useReducer, useRef } from 'react';
import { isReached } from '../../../../../src/shared/habit-plan';
import { type Book, type Habit, totals } from '../../../../../src/shared/habits';

/** How a habit looks once its day is done. Its text gets the strongest colour, so it stays easy to read. */
export const DONE =
  'opacity-70 transition-opacity hover:opacity-100 has-[:focus-visible]:opacity-100 motion-reduce:transition-none [&_.text-muted-foreground]:text-foreground';

/** Its goal of that day is reached. While the timer of Focus runs, there is still something to do. */
export const isDoneOn = (book: Book, habit: Habit, day: string) =>
  isReached(habit, day, totals(book, habit.id).get(day) ?? 0) &&
  !(habit.id === 'focus' && book.started !== null);

type One = { id: string };

const MENU = '[aria-haspopup=menu][aria-expanded=true]';

/** What is still to do first. Inside each of the two groups the usual order stays. */
export const doneLast = <T extends One>(all: readonly T[], isDone: (one: T) => boolean): T[] => [
  ...all.filter((one) => !isDone(one)),
  ...all.filter(isDone),
];

/** Each one where it was. What is new comes at the end. */
export function keepPlaces<T extends One>(all: readonly T[], ids: readonly string[]): T[] {
  const places = new Map(ids.map((id, at) => [id, at]));
  const placeOf = ({ id }: T) => places.get(id) ?? ids.length;
  return [...all].sort((a, b) => placeOf(a) - placeOf(b));
}

/**
 * Puts what is done last, but never while the pointer or the keyboard is in the
 * list: no row moves away from under it. `of` names what the list shows, such
 * as the day. Another one is put in order at once. `done` are the ones that
 * stand last, which can be others than those that are done by now.
 */
export function useDoneLast<T extends One>(
  all: readonly T[],
  isDone: (one: T) => boolean,
  of: string,
) {
  const [, look] = useReducer((count: number) => count + 1, 0);
  const inside = useRef({ pointer: false, keyboard: false });
  const kept = useRef<{ of: string; ids: string[]; done: Set<string> }>(undefined);
  const list = useRef<HTMLElement>(null);
  const { pointer, keyboard } = inside.current;
  // The menu of a row takes the pointer and the keyboard, but still belongs to that row.
  const isBusy = pointer || keyboard || !!list.current?.querySelector(MENU);
  if (!kept.current || kept.current.of !== of || !isBusy)
    kept.current = {
      of,
      ids: doneLast(all, isDone).map(({ id }) => id),
      done: new Set(all.filter(isDone).map(({ id }) => id)),
    };
  const { ids, done: stored } = kept.current;
  // One that is new since then is among those still to do, and one that is gone counts nowhere.
  const rows = doneLast(keepPlaces(all, ids), ({ id }) => stored.has(id));
  const done = new Set(rows.filter(({ id }) => stored.has(id)).map(({ id }) => id));
  const order = [...rows.map(({ id }) => id), done.size].join();
  const focused = list.current && document.activeElement;
  // A row that is moved loses the keyboard. It gets it back.
  useLayoutEffect(() => {
    if (!(focused instanceof HTMLElement) || !list.current?.contains(focused)) return;
    if (document.activeElement === document.body) focused.focus({ preventScroll: true });
    // It went into the closed part, whose line takes the keyboard.
    if (focused.closest('[hidden]'))
      list.current?.querySelector<HTMLElement>('[data-habits-completed]')?.focus({ preventScroll: true });
  }, [order]);
  // Not through React, which counts the dialog of a row as part of the list.
  const ref = useCallback((box: HTMLElement | null) => {
    list.current = box;
    if (!box) return;
    const stop = new AbortController();
    const on = (name: string, run: (event: Event) => void) =>
      box.addEventListener(name, run, { capture: name === 'pointerdown', signal: stop.signal });
    const points = () => void (inside.current.pointer = true);
    on('pointerenter', points);
    // The page may have opened under a pointer that was already there.
    on('pointerdown', points);
    on('pointerleave', () => {
      inside.current.pointer = false;
      look();
    });
    on('focusin', ({ target }) => {
      inside.current.keyboard = (target as HTMLElement).matches(':focus-visible');
      // Such as after a menu was closed with the pointer somewhere else.
      look();
    });
    on('focusout', (event) => {
      if (box.contains((event as FocusEvent).relatedTarget as Node | null)) return;
      inside.current.keyboard = false;
      look();
    });
    return () => {
      stop.abort();
      inside.current = { pointer: false, keyboard: false };
    };
  }, []);
  return { rows, ref, done };
}
