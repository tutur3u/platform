import { join } from 'node:path';
import { accountWeb } from '../account-renewal.ts';
import { account } from '../active-account.ts';
import { identityOf } from '../identity.ts';
import { KnownAnswer } from '../known-answer.ts';
import { readPicture } from '../profile/picture.ts';
import { watchSignIn } from '../sign-in-watch.ts';
import { Libraries } from './libraries.ts';
import { readLibraries } from './list.ts';
import { LibraryPictures } from './pictures.ts';
import type { Keychain } from '../this-mac/keys.ts';

/** The libraries of whoever is signed in on the website. */
export function startLibraries(
  folder: string,
  keychain: Keychain,
  isOffline: () => boolean
): Libraries {
  const read = () => account.read();
  const libraries = new Libraries({
    ...{ webFor: accountWeb(account, isOffline), isOffline },
    person: async () => identityOf(await read()),
    known: new KnownAnswer(join(folder, 'libraries.json'), readLibraries),
    pictures: new LibraryPictures({
      ...{ path: join(folder, 'library-pictures'), keychain, isOffline },
      read: readPicture,
    }),
  });
  const signIn = watchSignIn({
    read,
    onChanging: () => libraries.signInChanging(),
    onSettled: (next) => libraries.signInSettled(next),
  });
  account.follow(signIn);
  return libraries;
}
