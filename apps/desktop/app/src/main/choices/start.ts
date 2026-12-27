import { join } from 'node:path';
import { accountPerson } from '../account-person.ts';
import { KnownAnswer } from '../known-answer.ts';
import { appLanguage } from '../language.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import { readKnown } from './stored.ts';
import { choicesTable } from './table.ts';

/** The choices for Tasks and Calendar, for whoever is signed in. */
export function startChoices(
  folder: string,
  isOffline: () => boolean,
  isHere: () => boolean
): OwnTable {
  const known = new KnownAnswer(join(folder, 'app-choices.json'), readKnown);
  const account = accountPerson((person) => known.of(person), isOffline);
  return choicesTable({
    ...{ ...account, known, isOffline, isHere },
    get language() {
      return appLanguage();
    },
  });
}
