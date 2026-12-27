import { session } from 'electron';
import { accountWeb } from './account-renewal.ts';
import type { WebFor } from './account-web.ts';
import { SESSION_PARTITION, START_URL } from './config.ts';
import { type Identity, identityOf } from './identity.ts';
import { watchSignIn } from './sign-in-watch.ts';

/** Who is signed in now. Undefined if that cannot be read. */
export type AskPerson = () => Promise<Identity | null | undefined>;

/** The account of whoever is signed in on the website. */
export function accountPerson(
  /** Not told of a sign-in that can't be read: it is still somebody's. */
  settled: (person: string | null) => void,
  isOffline: () => boolean
): { webFor: WebFor; person: AskPerson } {
  const web = session.fromPartition(SESSION_PARTITION);
  const { cookies } = web;
  const read = () => cookies.get({ url: START_URL });
  const signIn = watchSignIn({
    read,
    onChanging() {},
    onSettled(next) {
      if (next !== undefined) settled(next?.person ?? null);
    },
  });
  cookies.on('changed', (_event, cookie) => signIn.changed(cookie));
  const person = async () => identityOf(await read());
  return { webFor: accountWeb(web, isOffline), person };
}
