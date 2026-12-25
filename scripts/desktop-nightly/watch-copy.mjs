const EVERY = 5;
const FAILED = 'look failed';
const yes = (value) => (value === null ? FAILED : value ? 'yes' : 'no');
const STATES = ['none', 'placed', 'opened'];
/** A look that fails is told as such, and never ends the check. */
const from = (probe) => {
  try {
    return probe();
  } catch {
    return null;
  }
};

const inGB = (bytes) =>
  bytes === null ? FAILED : `${(bytes / 1e9).toFixed(1)} GB`;

/** What the app goes by when it says how much space a copy needs. */
export function diskLine({ type, isSame, freeBytes }) {
  const free = inGB(from(freeBytes));
  return `DISK type ${from(type) ?? FAILED}, same disk ${yes(from(isSame))}, free ${free}`;
}

/**
 * The most the app asks for before a copy of these files: its rule for two
 * disks. On one disk it asks for less.
 */
export const spaceFor = (files) =>
  files.reduce(
    (sum, { name, size }) => sum + (name.startsWith('lumen.db') ? 3 : 1) * size,
    500_000_000
  );

/**
 * Waits for the end of a copy with one long look, `isDone`, whose answer alone
 * counts. Beside it, this only looks and says what is there: about every five
 * seconds, at the end, and when the copy begins. It presses nothing.
 *
 * `windows` gives whether the question is there, and the number of another known
 * window, 0 for none. Null is a look that failed, never "none". `state` is the
 * one in the note of the copy. The log is public, so `say` gets nothing but fixed
 * words and numbers.
 */
export async function watchCopy({
  isDone,
  windows,
  hasHalf,
  hasPlace,
  state,
  isCopying,
  isEngine,
  isAsking,
  freeBytes,
  isUnchanged,
  say,
  sleep,
  now = Date.now,
}) {
  const start = now();
  const age = () => (now() - start) / 1000;
  let isOver = false;
  let hasBegun = false;
  const tell = async () => {
    const at = Math.round(age());
    const [question, other] = await windows().catch(() => [null, null]);
    const noted = from(state);
    const words = [
      `question ${yes(question)}`,
      `window ${other === null ? FAILED : other || 'none'}`,
      `half ${yes(from(hasHalf))}`,
      `place ${yes(from(hasPlace))}`,
      `note ${STATES.includes(noted) ? noted : FAILED}`,
      `copying ${yes(from(isCopying))}`,
      `engine ${yes(from(isEngine))}`,
      `asking ${yes(from(isAsking))}`,
      `free ${inGB(from(freeBytes))}`,
    ];
    say(`WATCH ${at} s: ${words.join(', ')}`);
  };
  const begins = async () => {
    for (; !isOver && !hasBegun; await sleep(100)) {
      hasBegun = Boolean(from(hasHalf));
      if (hasBegun) say(`WATCH the copy began after ${age().toFixed(1)} s`);
    }
  };
  const tells = async () => {
    for (let next = EVERY; !isOver; await sleep(100)) {
      if (age() < next) continue;
      next += EVERY;
      await tell();
    }
  };
  const done = isDone().finally(() => {
    isOver = true;
  });
  const [isSaid] = await Promise.all([done, begins(), tells()]);
  await tell();
  if (!hasBegun) say('WATCH no copy was seen to begin');
  say(`WATCH the data of Lumen is unchanged: ${yes(from(isUnchanged))}`);
  return isSaid;
}
