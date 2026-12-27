/**
 * Counts `ms` down while the computer is awake. A step over a second means it slept, or stood still for
 * another reason, and counts as one. The document reader takes this function along as text, so it uses nothing from outside.
 */
export function countdown(ms: number, now = Date.now) {
  let last = now();
  return () => {
    const at = now();
    ms -= Math.max(0, Math.min(at - last, 1_000));
    last = at;
    return ms;
  };
}

/** Runs `end` after `ms` awake, unless the returned function is called before. */
export function awakeTimeout(end: () => void, ms: number) {
  const left = countdown(ms);
  const timer = setInterval(() => { if (left() <= 0) { clearInterval(timer); end(); } }, 250);
  return () => clearInterval(timer);
}
