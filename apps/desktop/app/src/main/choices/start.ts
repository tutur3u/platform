import { join } from 'node:path';
import { accountPerson } from '../account-person.ts';
import { KnownAnswer } from '../known-answer.ts';
import { appLanguage } from '../language.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import { choicesChanged, choicesFrom, onChoices, together } from './now.ts';
import { OwnChoices } from './own.ts';
import { readKnown } from './stored.ts';
import { choicesTable } from './table.ts';

/** The choices for Tasks and Calendar, for whoever is signed in, or nobody. */
export function startChoices(
  folder: string,
  isOffline: () => boolean,
  isHere: () => boolean,
  /** For the pages that show what a choice orders, like Contacts. */
  tellPages?: () => void
): OwnTable {
  if (tellPages) onChoices(tellPages);
  const known = new KnownAnswer(join(folder, 'app-choices.json'), readKnown);
  const own = new OwnChoices(join(folder, 'app-preferences.json'));
  const changed = () => void choicesChanged();
  const account = accountPerson((person) => {
    known.of(person);
    changed();
  }, isOffline);
  choicesFrom(async () => {
    // A sign-in that can't be read must not keep anybody from their tasks.
    const who = await account.person().catch(() => null);
    return together(own.all(), who ? known.of(who.person) : null);
  });
  return choicesTable({
    ...{ ...account, known, own, changed, isOffline, isHere },
    get language() {
      return appLanguage();
    },
  });
}
