// One step, and one line of the public log for it. A stop says who was wrong:
// `FAIL APP` (the app did something wrong) or `NOT TESTED TEST` (the test did
// not find or could not do something), with the step and the word. The words are
// made up or from the public source. No path is ever written here.
import { writeFileSync } from 'node:fs';
import {
  isThere,
  note,
  PATHS,
  picture,
  prompts,
} from '../desktop-canary/signed-use/mac.mjs';
import { NOT_TESTED, RED, Stop } from '../desktop-canary/signed-use/words.mjs';

let isUpdated = false;
/** From here on, any question of macOS is the app's fault. */
export const updated = () => {
  isUpdated = true;
};

/** A question of macOS blocks the app, and would look like a missing word. */
function asked() {
  try {
    return prompts();
  } catch {
    return [];
  }
}

export async function step(name, action, { isSecret = false } = {}) {
  try {
    await action();
    console.log(`PASS ${name}`);
  } catch (error) {
    let word = error instanceof Stop ? error.word : NOT_TESTED;
    let said =
      error instanceof Stop
        ? error.message
        : `unexpected ${error?.code ?? error?.status ?? 'error'}`;
    const questions = isUpdated ? asked() : [];
    if (questions.length) {
      word = RED;
      said = `macOS asks something after the update (${questions.join()}); ${said}`;
    }
    writeFileSync(PATHS.word, word);
    try {
      note(`${name}: ${word}: ${isSecret ? said : (error?.stack ?? error)}`);
      if (!isSecret && isThere(PATHS.hands)) picture('end');
    } catch {
      // The word is written, and nothing else may reach the log.
    }
    console.log(
      `${word === RED ? 'FAIL APP' : 'NOT TESTED TEST'} ${name}: ${said}`
    );
    process.exit(1);
  }
}
