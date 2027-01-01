import { registerHooks } from 'node:module';
import test from 'node:test';
import type { AppWindow } from '../src/main/app-window.ts';
import type { Libraries } from '../src/main/libraries/libraries.ts';
import type { Library } from '../src/main/libraries/list.ts';
import type { Page } from '../src/main/pages/bridge.ts';
import type { OwnPages } from '../src/main/pages/own-pages.ts';
import type { Planner } from '../src/main/home/here.ts';
import type { HomeState } from '../src/shared/home.ts';
import { followersOf } from './account-store.ts';
import { session } from './fake-electron.ts';
import { event } from './this-mac-help.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
export const { account } = await import('../src/main/active-account.ts');
export const { startHome } = await import('../src/main/home/start.ts');
export const { setLocked } = await import('../src/main/lock/state.ts');
export const gate = await import('../src/main/offline/gate.ts');
const { SESSION_PARTITION } = await import('../src/main/config.ts');

export const MINE: Library = {
  ...{ id: '11111111-1111-4111-8111-111111111111', name: 'Mine' },
  personal: true,
};
export const TEAM: Library = {
  ...{ id: '22222222-2222-4222-8222-222222222222', name: 'Team' },
  personal: false,
};
export const EVENT = '33333333-3333-4333-8333-333333333333';
export const website = session.fromPartition(SESSION_PARTITION) as unknown as {
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  cookies: {
    value: string;
    emit(name: string, event: object, cookie: object): void;
  };
};
/** How many follow the sign-in now. */
export const followers = followersOf(account);
export const settled = (ms = 160) =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** The cookie of somebody whose sign-in lasts for an hour, or this long. */
export function be(person: string | null, seconds = 3600): void {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const exp = Date.now() / 1000 + seconds;
  const claims = { sub: person, session_id: person, aal: 'aal1', exp };
  website.cookies.value = person
    ? `base64-${part({ access_token: `x.${part(claims)}.x` })}`
    : '';
}
export function signIn(person: string | null, seconds?: number): void {
  be(person, seconds);
  website.cookies.emit('changed', {}, { name: 'sb-test-auth-token' });
}

export async function start(
  t: test.TestContext,
  on = true,
  planner?: Planner,
  isForAll = false
) {
  const now = {
    on,
    here: false,
    sure: true,
    anew: 0,
    window: true,
    signedIn: true,
    chat: true,
  };
  const asked: string[] = [];
  const opened: [string, boolean][] = [];
  /** What the page was told, and where the window was sent. */
  const told: (string | undefined)[] = [];
  const shown: unknown[][] = [];
  const listeners = new Set<() => void>();
  website.fetch = async (url) => {
    asked.push(url.replace('https://tuturuuu.com', ''));
    if (url.includes('/ai/chats')) return Response.json([]);
    if (url.includes('/users/me/tasks')) {
      const none = { overdue: [], today: [], upcoming: [] };
      return Response.json({ ...none, totalActiveTasks: 0 });
    }
    const team = url.includes(TEAM.id);
    const row = {
      ...{ id: EVENT, title: team ? 'Team event' : 'My event', color: 'red' },
      start_at: new Date().toISOString(),
      end_at: new Date().toISOString(),
    };
    return Response.json({ data: [row] });
  };
  be('anna');
  const libraries = {
    at: (word: string) => (word === 'personal' ? MINE : TEAM),
    hold: (library: Library) => () => (now.sure ? library : null),
    onChange(run: () => void) {
      listeners.add(run);
      return () => listeners.delete(run);
    },
  } as unknown as Libraries;
  const window = {
    apps: {
      isHere: () => now.here,
      isOffline: () => gate.isOn(),
      isSignedIn: () => now.signedIn,
      own: () => ['habits'],
      showHere: (...where: unknown[]) => void shown.push(where),
    },
    openApp: (app: string) => void shown.push([app]),
    openAt: (address: string, isExact: boolean) =>
      opened.push([address, isExact]),
  } as unknown as AppWindow;
  const pages = {
    item: 'home',
    has: (app: string) => app !== 'chat' || now.chat,
    changed: (reason?: string) => void told.push(reason),
    loadAnew: () => void (now.anew += 1),
  } as unknown as OwnPages;
  let starts = 0;
  const home = startHome(
    { isOn: () => now.on },
    () => {
      starts += 1;
      return libraries;
    },
    () => ({ window: now.window ? window : null, pages, planner }),
    isForAll
  );
  t.after(() => {
    // A Home that nothing ends would still ask after a lock in the next test.
    now.window = false;
    now.on = false;
    home.turned();
    // In Dev no switch ends it, so its listener would stay for the next test.
    if (isForAll) followers.quit();
    setLocked(false);
    gate.set(false);
  });
  home.at('personal', true);
  await settled(50);
  const call = (name: string, value: object = {}, page = {} as Page) =>
    home.table.run(name, value, () => true, page) as {
      ok: boolean;
      value?: unknown;
    };
  const title = () => {
    const state = call('home.state').value as HomeState | null | undefined;
    const part = state?.agenda;
    return part?.status === 'known' ? part.rows[0]?.title : null;
  };
  const tell = () => {
    for (const run of listeners) run();
  };
  return {
    ...{ asked, call, home, listeners, now, opened, shown, tell, title, told },
    starts: () => starts,
  };
}
