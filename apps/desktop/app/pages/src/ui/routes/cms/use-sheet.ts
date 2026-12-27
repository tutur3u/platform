import { toast } from '@tuturuuu/ui/sonner';
import { type RefObject, useEffect, useRef, useState } from 'react';
import type { Kind } from './calls';
import { type Given, isDirty, isStuck, openSheet, type Sheet } from './sheet';

const PAUSE = 1_000;
/** Somebody who never pauses doesn't wait longer than this. */
const LONGEST_WAIT = 5_000;
/** A save that failed is tried again by itself: the app may only have been locked. */
const AGAIN = 10_000;
/** What the page asks an open sheet before something else takes its place. */
export type Leaving = Pick<
  ReturnType<typeof openSheet>,
  'flush' | 'waits' | 'canFinish' | 'onlyHeld' | 'discard'
> & { now: () => { id?: string; draft?: unknown } };
/** How the page knows its open sheets, each by the number it was opened with. */
export interface Place {
  number: number;
  sheets: RefObject<Map<number, Leaving>>;
  onSaved: () => void;
}

/** Each sheet has one message at most, so that a new one takes the place of the old. */
export const messageOf = (number: number) => `cms-sheet-${number}`;

/** One section or one piece of content that saves itself on this Mac. */
export function useSheet<K extends Kind>({
  place: { number, sheets, onSaved },
  ...given
}: Given<K> & { place: Place }) {
  const [open] = useState(() =>
    openSheet<K>(given, { change: (next) => setSheet(next), saved: onSaved })
  );
  const [sheet, setSheet] = useState<Sheet<K>>(open.now);
  const dirty = isDirty(sheet);
  const since = useRef<number>(undefined);
  useEffect(() => {
    if (!dirty || sheet.saving) since.current = undefined;
    else since.current ??= Date.now();
    if (
      !dirty ||
      sheet.saving ||
      isStuck(sheet) ||
      (!sheet.unsure && !given.ready(sheet.draft, sheet.id))
    )
      return;
    const timer = setTimeout(
      () => void open.autosave(),
      sheet.failure
        ? AGAIN
        : Math.max(
            0,
            Math.min(PAUSE, (since.current ?? 0) + LONGEST_WAIT - Date.now())
          )
    );
    return () => clearTimeout(timer);
  }, [sheet]);
  useEffect(() => {
    sheets.current.set(number, open);
    // Nobody types here any more, so a number is saved as it stands.
    const leave = () => void open.flush();
    window.addEventListener('blur', leave);
    return () => {
      window.removeEventListener('blur', leave);
      sheets.current.delete(number);
      toast.dismiss(messageOf(number));
    };
  }, []);
  // A message goes away once it is settled. An old "Discard changes" must never reach newer words.
  const settled = !dirty && !sheet.saving && !sheet.held;
  useEffect(() => {
    if (settled) toast.dismiss(messageOf(number));
  }, [settled]);
  useEffect(() => {
    if (dirty) toast.dismiss(messageOf(number));
  }, [dirty]);
  useEffect(() => {
    if (!sheet.held) toast.dismiss(messageOf(number));
  }, [sheet.held]);
  return { ...open, ...sheet, dirty };
}
