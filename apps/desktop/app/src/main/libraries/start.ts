import { join } from 'node:path';
import { session } from 'electron';
import { accountWeb } from '../account-renewal.ts';
import { SESSION_PARTITION, START_URL } from '../config.ts';
import { identityOf } from '../identity.ts';
import { KnownAnswer } from '../known-answer.ts';
import { watchSignIn } from '../sign-in-watch.ts';
import { Libraries } from './libraries.ts';
import { readLibraries } from './list.ts';

/** The libraries of whoever is signed in on the website. */
export function startLibraries(
  folder: string,
  isOffline: () => boolean
): Libraries {
  const web = session.fromPartition(SESSION_PARTITION);
  const { cookies } = web;
  const read = () => cookies.get({ url: START_URL });
  const libraries = new Libraries({
    ...{ webFor: accountWeb(web, isOffline), isOffline },
    person: async () => identityOf(await read()),
    known: new KnownAnswer(join(folder, 'libraries.json'), readLibraries),
  });
  const signIn = watchSignIn({
    read,
    onChanging: () => libraries.signInChanging(),
    onSettled: (next) => libraries.signInSettled(next),
  });
  cookies.on('changed', (_event, cookie) => signIn.changed(cookie));
  return libraries;
}
