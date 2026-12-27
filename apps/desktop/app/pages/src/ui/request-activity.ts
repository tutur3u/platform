/** How long after the last request work it started in the background may still ask for a key. */
const QUIET_MS = 10_000;

let open = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let busy = false;
const listeners = new Set<() => void>();
const set = (value: boolean) => {
  if (busy === value) return;
  busy = value;
  for (const notify of listeners) notify();
};

/** Whether a request that may use a saved key is open, or was a moment ago. */
export const requests = {
  start() {
    open += 1;
    clearTimeout(timer);
    set(true);
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      open -= 1;
      if (open === 0) timer = setTimeout(() => set(false), QUIET_MS);
    };
  },
  busy: () => busy,
  /** Whether one is open right now. */
  running: () => open > 0,
  subscribe(notify: () => void) {
    listeners.add(notify);
    return () => { listeners.delete(notify); };
  },
};
