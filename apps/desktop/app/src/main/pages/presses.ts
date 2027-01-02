/** What a person pressed just before a call counts for this long. */
export const CLICK_MS = 1_000;
/** Nobody presses twice in this time with VoiceOver. */
const BETWEEN_MS = 500;
/** A button or key that is down for longer was let go somewhere else. */
const HELD_MS = 10_000;

/** Where somebody pressed. All of it has to be the same when it counts. */
export type Spot = {
  /** The loaded document. After loading again it is another one. */
  page: object;
  /** The whole address. */
  place: string;
  lockTurn: number;
};

/**
 * What was pressed in one view. Each press opens one thing at most.
 *
 * The main process sees a mouse and a keyboard itself (`mouse`, `key`). A press
 * of VoiceOver, Voice Control or Switch Control comes as neither: only the page
 * hears it, and its preload reports it (`report`). Such a report is worth less,
 * so it has a way of its own (`wasReported`), and never counts beside a real
 * press, whether that one was used or not.
 */
export function createPresses(
  /** Null: nothing can be pressed there now, or the app is locked. */
  spot: () => Spot | null,
  clock = Date.now
) {
  let click = 0;
  let isBehind = false;
  let lastReal = Number.NEGATIVE_INFINITY;
  let downSince: number | null = null;
  let lastReport = Number.NEGATIVE_INFINITY;
  let reported: (Spot & { at: number }) | null = null;

  const isAt = (then: Spot) => {
    const now = isBehind ? null : spot();
    return (
      now !== null &&
      now.page === then.page &&
      now.place === then.place &&
      now.lockTurn === then.lockTurn
    );
  };
  const real = () => {
    lastReal = clock();
    reported = null;
  };
  return {
    mouse(type: string): void {
      if (isBehind) return;
      if (type === 'mouseDown') {
        real();
        downSince = clock();
        click = clock();
      } else if (type === 'mouseUp') {
        real();
        downSince = null;
        // Someone may have held it down for a while.
        if (click) click = clock();
      }
    },
    key(type: string, key: string, isAutoRepeat: boolean): void {
      if (isBehind || (key !== 'Enter' && key !== ' ')) return;
      if (type !== 'keyDown' && type !== 'keyUp') return;
      real();
      downSince = type === 'keyDown' ? clock() : null;
      if (type === 'keyDown' && !isAutoRepeat) click = clock();
    },
    /** The preload heard a press that was neither. */
    report(): void {
      const now = clock();
      const at = isBehind ? null : spot();
      if (!at || now - lastReal < CLICK_MS || now - lastReport < BETWEEN_MS)
        return;
      if (downSince !== null && now - downSince < HELD_MS) return;
      lastReport = now;
      reported = { ...at, at: now };
    },
    /** Uses up a press of the mouse or of Enter or Space. */
    wasClicked(): boolean {
      const isNow = click !== 0 && clock() - click <= CLICK_MS;
      click = 0;
      return isNow;
    },
    /**
     * Uses up a reported press. Null without one. What it gives says, also
     * after a question, whether the person is still at the same place.
     */
    wasReported(): (() => boolean) | null {
      const last = reported;
      reported = null;
      if (!last || clock() - last.at > CLICK_MS || !isAt(last)) return null;
      return () => isAt(last);
    },
    /** The page went somewhere, or the keyboard did. */
    forget(): void {
      reported = null;
      downSince = null;
    },
    /** Something lies over the view, or no longer does. */
    setBehind(is: boolean): void {
      isBehind = is;
      click = 0;
      reported = null;
      downSince = null;
    },
  };
}
