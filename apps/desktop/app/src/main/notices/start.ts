import { join } from 'node:path';
import { session } from 'electron';
import { accountWeb } from '../account-renewal.ts';
import { SESSION_PARTITION, START_URL } from '../config.ts';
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
  const web = session.fromPartition(SESSION_PARTITION);
  const { cookies } = web;
  const read = () => cookies.get({ url: START_URL });
  const known = new KnownChoices(join(folder, 'notices.json'));
  const signIn = watchSignIn({
    read,
    onChanging() {},
    onSettled(next) {
      // A sign-in that can't be read is still somebody's.
      if (next !== undefined) known.of(next?.person ?? null);
    },
  });
  cookies.on('changed', (_event, cookie) => signIn.changed(cookie));
  const person = async () => identityOf(await read());
  return noticesTable({
    webFor: accountWeb(web, isOffline),
    ...{ person, known, isOffline, isHere },
  });
}
