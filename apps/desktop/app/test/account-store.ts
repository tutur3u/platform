import type {
  AccountStore,
  ActiveAccount,
} from '../src/main/active-account.ts';

type Site = {
  cookies: { get(filter: object): Promise<unknown> };
  fetch: unknown;
};

/** A website of a test as the store of the account that is active. */
export function activeStore(site: Site, key: object = {}) {
  const leaving = new AbortController();
  const store: AccountStore = {
    key,
    read: () => site.cookies.get({}) as ReturnType<AccountStore['read']>,
    fetch: ((...asked: unknown[]) =>
      (site.fetch as (...asked: unknown[]) => unknown)(
        ...asked
      )) as AccountStore['fetch'],
    left: leaving.signal,
  };
  return {
    store: () => store,
    /** Another account is active from here on. */
    leave: () => leaving.abort(new Error('Another account is active')),
  };
}

/** Those that follow the sign-in from here on. */
export function followersOf(account: ActiveAccount) {
  const stops = new Set<() => void>();
  const follow = account.follow.bind(account);
  account.follow = (follower) => {
    const end = follow(follower);
    const stop = () => {
      stops.delete(stop);
      end();
    };
    stops.add(stop);
    return stop;
  };
  return {
    count: () => stops.size,
    /** As when the app quits: nobody hears of the sign-in any more. */
    quit: () => {
      for (const stop of [...stops]) stop();
    },
  };
}
