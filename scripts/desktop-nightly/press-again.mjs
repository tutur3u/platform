/** Every window the app can answer with, as its texts begin. */
export const ANSWERS = [
  '^Copying your data from Lumen',
  '^Lumen.s data isn.t there any more',
  '^Lumen is still open',
  '^This data is from an older Lumen',
  '^This data is from a newer Lumen',
  '^There isn.t enough free space',
  '^Lumen.s data changed during the copy',
  '^Lumen.s data can.t be read as a whole',
  '^Lumen.s folder isn.t as expected',
  '^Lumen in Tuturuuu is still closing',
  '^Lumen.s folder in Tuturuuu can.t be read',
  '^The copy didn.t work',
  '^Copy your data from Lumen\\?',
  '^Nothing was copied from Lumen',
  '^An AI key is still being removed',
  '^Your data from .* is already here',
  '^Please begin again in Lumen',
  '^Lumen.s database in Tuturuuu is missing or empty',
  '^No data from the Lumen app was found',
  '^Your Lumen data is now in Tuturuuu',
  '^Opening Lumen',
  '^Your data from the Lumen app isn.t here yet',
  '^Only samples for now',
  '^Lumen could not start',
  '^Lumen.s database is missing or empty',
  '^Lumen stopped unexpectedly',
  '^Lumen can.t be shown',
  '^Some text in Lumen is not saved yet.',
  '^Lumen is still working.',
  '^Some text in Lumen is not saved yet, and Lumen is still working.',
  // The pages of Lumen itself.
  '^(Explorer|Datasets|Open menu)$',
];

const BETWEEN = 10;
const MOST = 5;
/** Only right after its start may the app drop a press. */
const EARLY = 60;
const LIMIT = 60;
/** A look of the app has its own such folder, and takes only a moment. */
const GOES = 5;

const rest = (ms) =>
  void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * Presses until the app answers, for one entry of its menu only. Right after its
 * start the app may drop a press, and nothing on the screen says so.
 *
 * `press` says "pressed", "refused" or "missing", which also means off. `look`
 * waits so many seconds for any window the app can answer with, and returns its
 * text. `state` says "free", "begun" while a folder for a copy is there, or
 * "changed" when the note or the process is another one.
 */
export function pressUntilAnswered({
  press,
  look,
  state,
  wanted,
  since,
  now = Date.now,
  pause = rest,
}) {
  const presses = [];
  const age = () => (now() - since) / 1000;
  const ends = (why) => ({ isShown: why === 'shown', why, presses, at: age() });
  let last = now();
  for (;;) {
    const before = state();
    if (before === 'changed') return ends('changed');
    const isAllowed =
      presses.length === 0 || (presses.length < MOST && age() < EARLY);
    if (before === 'free' && isAllowed) {
      const at = age();
      const answer = press();
      presses.push({ at, answer });
      if (answer !== 'pressed') return ends(answer);
      last = now();
    }
    const left = LIMIT - (now() - last) / 1000;
    if (left <= 0) return ends('none');
    const seconds = Math.ceil(Math.min(BETWEEN, left));
    const until = now() + seconds * 1000;
    const text = look(seconds);
    if (text !== null) {
      const [shownAt, shown] = [now(), age()];
      let after = state();
      while (after === 'begun' && now() - shownAt < GOES * 1000) {
        pause(200);
        after = state();
      }
      if (after !== 'free') return ends(after);
      if (presses.length === 0) return ends('early');
      return { ...ends(wanted.test(text) ? 'shown' : 'other'), at: shown };
    }
    // A look that ends early must not bring the next press closer.
    if (now() < until) return ends('broken');
  }
}

const WHY = {
  shown: 'the window',
  other: 'another window',
  early: 'a window before any press',
  none: 'no window, though the entry could be pressed',
  begun: 'a window, but a folder for a copy is there',
  changed: 'the note or the process is another one',
  missing: 'the entry is missing or off',
  refused: 'macOS refused the press',
  broken: 'the look ended early',
};
const KNOWN = 'KNOWN: click during the start check may have been dropped';

/** Fixed words and numbers only, because the log is public. */
export function lineOf(name, { why, presses, at }) {
  const made = presses.filter(({ answer }) => answer !== 'missing');
  const times = made.map(
    (one) =>
      `${Math.round(one.at)} s${one.answer === 'refused' ? ' refused' : ''}`
  );
  const isNever = why === 'none' && made.length === 0;
  const end = isNever ? 'no window, and the entry was never pressed' : WHY[why];
  const line = `PRESSES ${name}: ${made.length} (${times.join(', ')}), ${end} at ${Math.round(at)} s after the start`;
  return made.length > 1 ? `${line}. ${KNOWN}` : line;
}
