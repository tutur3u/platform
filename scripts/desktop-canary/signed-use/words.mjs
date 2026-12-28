// The only results that the public log and the summary know. A result that is
// missing, late or unclear is NOT TESTED, and that never counts as green.
export const GREEN = 'GREEN';
export const RED = 'RED';
export const NOT_TESTED = 'NOT TESTED';
/** Only of the control: the app was killed, and the last text is gone. */
export const LOSS_SEEN = 'LOSS SEEN';

/** Each round has a control, so no app is ever without one. */
export const ROUNDS = {
  first: ['install', 'forms', 'control'],
  rest: [
    'cms',
    'sheets',
    'slides',
    'whiteboards',
    'docs',
    'customer',
    'control',
  ],
};
/** These don't look for a lost text, so the control says nothing about them. */
const WITHOUT_CONTROL = ['install', 'customer'];

const isGood = (part, word) =>
  word === (part === 'control' ? LOSS_SEEN : GREEN);

/** A stop with the word that it means. `what` stays in the locked file. */
export class Stop extends Error {
  constructor(word, what) {
    super(what);
    this.word = word;
  }
}

/** What one job may report, after its Mac was cleaned up. */
export function wordOfJob(part, written, outcomes) {
  if (written === RED) return RED;
  const isEnded =
    outcomes.length > 0 && outcomes.every((one) => one === 'success');
  return isEnded && isGood(part, written) ? written : NOT_TESTED;
}

export const isRound = (round) => Object.hasOwn(ROUNDS, round);

/** The whole run. Without a control that saw the loss no app counts. */
export function judge({ round, words, results, attempt }) {
  const parts = isRound(round) ? ROUNDS[round] : [];
  const hasControl = words.control === LOSS_SEEN;
  const lines = parts.map((part) => {
    const word = words[part];
    if (word === RED) return { part, word: RED };
    if (!isGood(part, word)) return { part, word: NOT_TESTED };
    if (!hasControl && !WITHOUT_CONTROL.includes(part))
      return { part, word: NOT_TESTED, why: 'no control' };
    return { part, word };
  });
  const isGreen =
    lines.length > 0 &&
    lines.every(({ part, word }) => isGood(part, word)) &&
    results.length > 0 &&
    results.every((one) => one === 'success') &&
    attempt === '1';
  return { isGreen, lines };
}
