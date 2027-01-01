import type { AppLanguage } from '../../shared/apps/words.ts';
import { deleteEverything, linesOf, type Part } from './everything.ts';
import { everythingWords } from './everything-text.ts';

type Boxes = {
  sure(title: string, detail: string, yes: string): Promise<boolean>;
  tell(title: string, detail?: string): Promise<void>;
};

/**
 * The one action that deletes the entries of all apps on this Mac. No page can
 * start it. The person reads each part with its numbers and says yes twice.
 * True: something may be deleted, so what shows entries has to look again, also
 * after an error.
 *
 * Nothing calls it yet. Whoever gives it a button also calls `forget` of
 * `places/last-copy.ts` in the same change: that copy of workspaces is no part.
 */
export async function askForEverything(options: {
  parts: readonly Part[];
  language: AppLanguage;
  boxes: Boxes;
  /** Every page has saved what is typed. It tells the person if one has not. */
  kept(): Promise<boolean>;
  /** Runs it while no page that shows entries is open. They come again after. */
  closed<Value>(run: () => Promise<Value>): Promise<Value>;
  mayDelete(): boolean;
}): Promise<boolean> {
  const { boxes, closed, kept, language, mayDelete, parts } = options;
  const t = everythingWords(language);
  let isAgain = false;
  while (await kept()) {
    const lines = await linesOf(parts);
    const hasEntries = lines.length > 0;
    // Without entries there may still be copies of them, and one yes is enough.
    const questions = hasEntries
      ? [t.question(lines, isAgain), t.sure]
      : [t.leftovers];
    for (const { title, detail, yes } of questions)
      if (!(await boxes.sure(title, detail, yes))) return false;
    // What was typed during the questions is saved, and then counts as added.
    if (!(await kept())) return false;
    const outcome = await closed(() =>
      deleteEverything(parts, lines, mayDelete)
    );
    if (outcome.is === 'changed') {
      isAgain = true;
      continue;
    }
    const end = t.end(outcome.left, outcome.kept, hasEntries);
    await boxes.tell(end.title, end.detail);
    return true;
  }
  return false;
}
