import { session } from 'electron';
import { accountWeb } from '../account-renewal.ts';
import { accountTurns, type TurnsHost } from '../account-turns.ts';
import { readAccountAt, type WebFor } from '../account-web.ts';
import { SESSION_PARTITION, START_URL } from '../config.ts';
import { identityOf } from '../identity.ts';
import { lockTurn } from '../lock/state.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import { readPerson } from '../profile/account.ts';
import { PROFILE_AT } from '../profile/website.ts';

/** Read only the current server profile. No identity, URL or field list from the page. */
export function profileTable(host: TurnsHost & { webFor: WebFor }): OwnTable {
  const turn = accountTurns(host, { most: 20, within: 60_000 });
  return {
    names: ['settings.profile'],
    async run(name, value, isCurrent) {
      if (
        name !== 'settings.profile' ||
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
        return profile && { name: profile.name, email: profile.email };
      });
      return done && current()
        ? { ok: true, value: done.answer }
        : { ok: false, why: 'failed' };
    },
  };
}

type Apps = {
  isHere(): boolean;
  isOffline(): boolean;
  isSignedIn(): boolean | null;
};

/** Asks the server only for somebody who is signed in, and not on this Mac. */
export function settingsProfile(
  account: { person(): string | null | undefined },
  apps: () => Apps | undefined
) {
  const isOffline = () => {
    const now = apps();
    return (
      !now ||
      account.person() == null ||
      now.isHere() ||
      now.isOffline() ||
      now.isSignedIn() !== true
    );
  };
  const web = session.fromPartition(SESSION_PARTITION);
  return profileTable({
    isOffline,
    person: async () => identityOf(await web.cookies.get({ url: START_URL })),
    webFor: accountWeb(web, isOffline),
  });
}
