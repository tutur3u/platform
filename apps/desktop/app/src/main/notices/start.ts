import { join } from 'node:path';
import { accountWeb } from '../account-renewal.ts';
import { account } from '../active-account.ts';
import { identityOf } from '../identity.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import { watchSignIn } from '../sign-in-watch.ts';
import { KnownChoices } from './known.ts';
import { noticesTable } from './table.ts';

/** The choices about messages, for whoever is signed in on the website. */
export function startNotices(
  folder: string,
  isOffline: () => boolean,
  isHere: () => boolean
): OwnTable {
  const read = () => account.read();
  const known = new KnownChoices(join(folder, 'notices.json'));
  const signIn = watchSignIn({
    read,
    onChanging() {},
    onSettled(next) {
      // A sign-in that can't be read is still somebody's.
      if (next !== undefined) known.of(next?.person ?? null);
    },
  });
  account.follow(signIn);
  const person = async () => identityOf(await read());
  return noticesTable({
    webFor: accountWeb(account, isOffline),
    ...{ person, known, isOffline, isHere },
  });
}
