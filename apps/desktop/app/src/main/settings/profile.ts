import { accountWeb } from '../account-renewal.ts';
import { accountTurns, type TurnsHost } from '../account-turns.ts';
import { readAccountAt, type WebFor } from '../account-web.ts';
import { account } from '../active-account.ts';
import type { AppsWindow } from '../apps/calls.ts';
import { identityOf } from '../identity.ts';
import { lockTurn } from '../lock/state.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import { line, type ReadPicture, readPerson } from '../profile/account.ts';
import { readPicture } from '../profile/picture.ts';
import { PROFILE_AT } from '../profile/website.ts';
import { accountReads } from './account-reads.ts';
import { PLAN_READS } from './plan.ts';
import { SECURITY_READS } from './security.ts';

/** What others see of the person. */
export type PublicProfile = {
  name: string;
  handle: string;
  bio: string;
  /** An address that holds the picture itself. Empty without one. */
  picture: string;
};

/** As long as the website lets it be. */
const MOST_BIO = 1_000;

/** Its own lines stay, and each is made safe to show. */
const bioOf = (value: unknown): string =>
  typeof value === 'string'
    ? value
        .slice(0, 4 * MOST_BIO)
        .split(/\r\n?|\n/u)
        .map((one) => line(one, MOST_BIO))
        .join('\n')
        .trim()
        .slice(0, MOST_BIO)
    : '';

/** Read only the current server profile. No identity, URL or field list from the page. */
export function profileTable(
  host: TurnsHost & { webFor: WebFor; picture?: ReadPicture }
): OwnTable {
  const turn = accountTurns(host, { most: 20, within: 60_000 });
  return {
    names: ['settings.profile', 'settings.publicProfile'],
    async run(name, value, isCurrent) {
      if (
        (name !== 'settings.profile' && name !== 'settings.publicProfile') ||
        !value ||
        typeof value !== 'object' ||
        Array.isArray(value) ||
        Object.keys(value).length ||
        host.isOffline()
      )
        return { ok: false, why: 'not-allowed' };
      const generation = lockTurn();
      const current = () =>
        isCurrent() && generation === lockTurn() && !host.isOffline();
      const done = await turn(current, async (person) => {
        const web = host.webFor(person, current, false);
        const answer = await readAccountAt(web, PROFILE_AT);
        const profile = readPerson(answer, person);
        if (!profile) return null;
        if (name === 'settings.profile')
          return { name: profile.name, email: profile.email };
        const about = answer as Record<string, unknown>;
        const picture =
          profile.pictureAt && current() && host.picture
            ? await host
                .picture(profile.pictureAt, new AbortController().signal)
                .catch(() => null)
            : null;
        return {
          name: line(about.display_name),
          handle: line(about.handle),
          bio: bioOf(about.bio),
          picture: picture ?? '',
        } satisfies PublicProfile;
      });
      return done && current()
        ? { ok: true, value: done.answer }
        : { ok: false, why: 'failed' };
    },
  };
}

/**
 * Offline mode is on, or nobody is signed in for certain. Which place is chosen
 * in the sidebar does not matter: these pages are about the person.
 */
export const hasNoProfile = (
  apps: Pick<AppsWindow, 'isOffline' | 'isSignedIn'> | undefined,
  person: string | null | undefined
): boolean =>
  !apps || person == null || apps.isOffline() || apps.isSignedIn() !== true;

/** All that Settings asks the account of the person. */
export function settingsAccount(isOffline: () => boolean): OwnTable[] {
  const host = {
    isOffline,
    person: async () => identityOf(await account.read()),
    webFor: accountWeb(account, isOffline),
    picture: readPicture,
  };
  return [
    profileTable(host),
    accountReads(host, { ...SECURITY_READS, ...PLAN_READS }),
  ];
}
