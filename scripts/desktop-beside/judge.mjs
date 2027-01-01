// The words of this test, and what makes the whole run green.
import { GREEN, NOT_TESTED, RED } from '../desktop-canary/signed-use/words.mjs';

/** Only of the control: one byte of Stable's data was changed, and it showed. */
export const CHANGE_SEEN = 'CHANGE SEEN';
/** What each part has to say. */
export const PARTS = { apart: GREEN, together: GREEN, control: CHANGE_SEEN };

const isPart = (part) => Object.hasOwn(PARTS, part);

/** What one job may report, after its Mac was cleaned up. */
export function wordOf(part, written, outcomes) {
  if (written === RED) return RED;
  const isEnded =
    outcomes.length > 0 && outcomes.every((one) => one === 'success');
  return isPart(part) && isEnded && written === PARTS[part]
    ? written
    : NOT_TESTED;
}

/** Without a control that saw the change, no comparison counts. */
export function judge({ words, result, attempt }) {
  const hasControl = words.control === CHANGE_SEEN;
  const lines = Object.entries(PARTS).map(([part, good]) => {
    const word = words[part];
    if (word === RED) return { part, word: RED };
    return { part, word: word === good && hasControl ? word : NOT_TESTED };
  });
  return {
    lines,
    isGreen:
      result === 'success' &&
      attempt === '1' &&
      lines.every(({ part, word }) => word === PARTS[part]),
  };
}
