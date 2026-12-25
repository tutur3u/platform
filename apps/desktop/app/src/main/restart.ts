/** People who never quit the app hear of the update once a day. */
const ASK_AGAIN_MS = 24 * 60 * 60 * 1000;

/**
 * Quits the app and opens it again, with the update if one is downloaded.
 * macOS installs that whenever the app quits; this offers to do it at once.
 * Only the person starts it, and it is a normal way out: the app asks about
 * unsaved text first, and staying leaves everything open.
 */
export function createRestart({
  now = Date.now,
  ask,
  quit,
  install,
  reopen,
}: {
  now?: () => number;
  /** Null if nobody can be asked now. The next return to the app asks. */
  ask(): Promise<boolean> | null;
  quit(): void;
  /** Ends the app, which must have no window any more. */
  install(): void;
  /** Has the app open again once it has ended. */
  reopen(): void;
}) {
  let isReady = false;
  let askedAt: number | null = null;
  let isWanted = false;
  const restart = () => {
    isWanted = true;
    quit();
  };
  return {
    isReady: () => isReady,
    ready() {
      isReady = true;
    },
    restart,
    /** Somebody came back to the app. */
    async inFront() {
      if (!isReady || (askedAt !== null && now() - askedAt < ASK_AGAIN_MS))
        return;
      const answer = ask();
      if (!answer) return;
      askedAt = now();
      if (await answer) restart();
    },
    /** Something wasn't saved, so the person kept the app open. */
    stayed() {
      isWanted = false;
    },
    /**
     * The last listener for `will-quit`. By then every window is closed, which
     * matters: with one open, Electron closes it itself, and an answer to stay
     * would install the update whenever that window closes later.
     */
    quits(event: { defaultPrevented: boolean; preventDefault(): void }) {
      if (!isWanted || event.defaultPrevented) return;
      isWanted = false;
      // Opened again by itself, this version would be in the installer's way.
      if (!isReady) return reopen();
      event.preventDefault();
      install();
    },
  };
}
