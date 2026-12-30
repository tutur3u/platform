import { BadFile } from './import.ts';
import type { MessageText } from './message-text.ts';
import { copies, message, type Said } from './messages.ts';
import type { Earlier } from './place.ts';
import { StoreFull } from './store.ts';

/** Asks which copy to go back to. Null: nobody can see the copies now. */
export function whichCopy(
  said: Said,
  found: Earlier[] | null,
  isOpen: boolean
): string {
  const { t } = said;
  const earlier = found ?? [];
  const some = earlier.length > 0;
  // A file that can't be opened is kept, but this list doesn't show it.
  const kept = isOpen ? t.goBackKept : t.goBackKeptOnly;
  return message(
    'book',
    t.goBackTitle,
    [some ? `${t.goBackText} ${kept}` : found ? t.goBackNone : t.goBackLocked],
    copies(earlier, said),
    [some ? ['cancel', t.cancel] : ['cancel', t.close, 'main']]
  );
}

/** Why a file did not come in, for the person who chose it. */
export function whyNotImported(error: unknown, t: MessageText): string {
  if (error instanceof BadFile) return t.importBad[error.why];
  return error instanceof StoreFull ? t.importBad['too-large'] : t.importError;
}
