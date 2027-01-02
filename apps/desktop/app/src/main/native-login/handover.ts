import type { Cookie, Session } from 'electron';
import { APP_ORIGIN } from '../config.ts';
import {
  emailOf,
  identityOf,
  isAuthCookie,
  sameIdentity,
} from '../identity.ts';

type Store = Pick<Session, 'cookies'>;

const signInOf = async (store: Store): Promise<Cookie[]> =>
  (await store.cookies.get({ url: APP_ORIGIN })).filter(isAuthCookie);

/** Whose finished sign-in it is. */
export const accountOf = async (store: Store): Promise<string | null> =>
  emailOf(await signInOf(store));

const remove = async (store: Store, cookies: readonly Cookie[]) => {
  for (const { name, path } of cookies)
    await store.cookies.remove(`${APP_ORIGIN}${path ?? '/'}`, name);
};

/**
 * Moves a finished sign-in into the store of the account, once. Only there does
 * it count, so this must come after the website has said that no step is left.
 * It never replaces anybody: with a sign-in there already, or one that nobody
 * can read, nothing changes. What did not arrive whole is taken out again.
 */
export async function handOver(
  from: Store,
  to: Store,
  stop: AbortSignal
): Promise<boolean> {
  const cookies = await signInOf(from);
  const who = identityOf(cookies);
  if (!who || (await signInOf(to)).length > 0 || stop.aborted) return false;
  const moved: Cookie[] = [];
  const whole = async () => {
    for (const cookie of cookies) {
      if (stop.aborted) return false;
      moved.push(cookie);
      await to.cookies.set({
        url: `${APP_ORIGIN}${cookie.path ?? '/'}`,
        name: cookie.name,
        value: cookie.value,
        ...(!cookie.hostOnly && cookie.domain && { domain: cookie.domain }),
        ...(cookie.path && { path: cookie.path }),
        secure: true,
        httpOnly: cookie.httpOnly === true,
        sameSite: cookie.sameSite,
        ...(cookie.expirationDate && {
          expirationDate: cookie.expirationDate,
        }),
      });
    }
    return sameIdentity(identityOf(await signInOf(to)), who) && !stop.aborted;
  };
  if (await whole().catch(() => false)) {
    // Two stores with one sign-in would renew it against each other.
    await remove(from, cookies).catch(() => {});
    await to.cookies.flushStore().catch(() => {});
    return true;
  }
  await remove(to, moved).catch(() => {});
  return false;
}
