// When a question of the app counts as closed, and what it means when one does
// not come. A page behind an open question can still be read, and the app still
// runs, so neither says that the question was answered.
import { setTimeout as sleep } from 'node:timers/promises';
import { RED, Stop } from '../desktop-canary/signed-use/words.mjs';
import { isGone } from '../desktop-canary-update/look.mjs';

const LOOKS = 10;

/**
 * Has to follow every answer. `marker` is on the page behind the question, so
 * an unread page is never taken for a closed question.
 */
export async function assertClosed(app, marker, title, said, pause = sleep) {
  // It may take a moment to go.
  for (let look = 0; look < LOOKS && app.shows(title, 0); look++)
    await pause(500);
  if (!isGone(app, marker, title, 3))
    throw new Stop(RED, `the question “${said}” is still open`);
}

/** Without a question the text may be lost, or the quit did nothing at all. */
export function withoutQuestion(app, text) {
  let isRunning;
  try {
    isRunning = app.isRunning();
  } catch {
    return 'it is unclear if the app still runs';
  }
  if (!isRunning) return 'the app has ended without asking';
  return app.shows(text, 3)
    ? 'the app still runs, and the text is there'
    : 'the app still runs, and the text was not seen';
}
