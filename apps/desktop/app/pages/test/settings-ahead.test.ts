import { afterEach, beforeEach, expect, test } from 'bun:test';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { startAppChoices } from '../src/ui/app/choices/choices-api';
import { followAppearance } from '../src/ui/app/look/look-api';
import { startNotices } from '../src/ui/app/notices/notices-api';
import { askAhead } from '../src/ui/app/settings/ahead';

type Given = { app?: string; ahead?: true };
/** The app around the page, with one person or nobody signed in. */
const mac = {
  person: 'anna' as string | null,
  isLate: false,
  asked: [] as string[],
  known: {} as Record<string, object | null>,
  changed: [] as (() => unknown)[],
};
async function call(name: string, given: Given) {
  const [part = '', what] = name.split('.');
  const isState = what === 'state';
  if (!isState)
    mac.asked.push(
      [part, given.app, given.ahead && 'ahead'].filter(Boolean).join(' ')
    );
  await soon();
  const { person } = mac;
  if (isState)
    return {
      ok: true,
      value: { signedIn: person !== null, known: mac.known[part] ?? null },
    };
  if (!person || mac.isLate) return { ok: false, why: 'failed' };
  const known = { ...mac.known[part], [given.app ?? 'all']: person };
  mac.known[part] = known;
  return { ok: true, value: given.app ? { known, failed: [] } : known };
}
const soon = () => new Promise((resolve) => setTimeout(resolve, 1));
const idle = (client: QueryClient) =>
  new Promise<void>((resolve) => {
    const done = () => {
      if (client.isFetching()) return;
      unsubscribe();
      resolve();
    };
    const unsubscribe = client.getQueryCache().subscribe(done);
    done();
  });

// Each listener awaits its own account refresh, including any new answers.
const notify = () => Promise.all(mac.changed.map((run) => run()));
const signIn = async (person: string | null) => {
  Object.assign(mac, { person, known: {} });
  await notify();
};

const before = Object.getOwnPropertyDescriptor(globalThis, 'window');
beforeEach(() => {
  Object.assign(mac, { person: 'anna', isLate: false, known: {} });
  Object.assign(mac, { asked: [], changed: [] });
  const onChange = (run: () => unknown) => {
    mac.changed.push(run);
    return () => {};
  };
  Object.defineProperty(globalThis, 'window', {
    ...{ configurable: true, value: { tuturuuu: { call, onChange } } },
  });
});
afterEach(() => {
  if (before) Object.defineProperty(globalThis, 'window', before);
  else Reflect.deleteProperty(globalThis, 'window');
});

const ALL = [
  ...['choices calendar ahead', 'choices contacts ahead'],
  ...['choices tasks ahead', 'notices ahead'],
];
function started() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, networkMode: 'always' } },
  });
  startAppChoices(client);
  startNotices(client);
  const has = (...key: string[]) => client.getQueryState(key)?.status;
  const inside = () =>
    JSON.stringify(
      client
        .getQueryCache()
        .getAll()
        .map(({ state }) => state.data)
    );
  return { client, has, inside };
}

test('the account is asked once, and only when the first page is there', async () => {
  const { client, has } = started();
  await idle(client);
  expect(mac.asked).toEqual([]);
  await askAhead(client);
  await askAhead(client);
  expect(mac.asked.sort()).toEqual(ALL);
  expect(has('app-choices', 'tasks')).toBe('success');
  expect(has('notices', 'account')).toBe('success');
});

test('nobody is asked for nobody', async () => {
  mac.person = null;
  const { client } = started();
  await askAhead(client);
  expect(mac.asked).toEqual([]);
  // Somebody signs in while Settings is open.
  await signIn('anna');
  expect(mac.asked.sort()).toEqual(ALL);
});

test('nothing of one person is left for the next, or for nobody', async () => {
  const { client, has, inside } = started();
  await askAhead(client);
  expect(inside()).toContain('anna');
  await signIn('ben');
  expect(inside()).not.toContain('anna');
  expect(inside()).toContain('ben');
  expect(mac.asked.sort()).toEqual([...ALL, ...ALL].sort());
  await signIn(null);
  expect(inside()).not.toContain('ben');
  expect(has('app-choices', 'tasks')).toBeUndefined();
});

test('another change on this Mac asks nobody again', async () => {
  const { client } = started();
  await askAhead(client);
  await notify();
  expect(mac.asked.length).toBe(ALL.length);
});

test('what failed leaves nothing behind, and the page asks itself', async () => {
  mac.isLate = true;
  const { client, has } = started();
  await askAhead(client);
  expect(has('app-choices', 'tasks')).toBeUndefined();
  expect(has('notices', 'account')).toBeUndefined();
});

test('a page that opens meanwhile is asked for as an open page', async () => {
  const { client } = started();
  await idle(client);
  const ahead = askAhead(client);
  await soon();
  // What the page does when it opens, with the question that is under way.
  const queryKey = ['app-choices', 'tasks'];
  const query = client.getQueryCache().find({ queryKey });
  const page = new QueryObserver(client, { ...query?.options, queryKey });
  const close = page.subscribe(() => {});
  await ahead;
  expect(mac.asked.filter((one) => one.startsWith('choices tasks'))).toEqual([
    'choices tasks ahead',
    'choices tasks',
  ]);
  close();
});

test('nothing of one person stays on a page that was open', async () => {
  const { client, has, inside } = started();
  await askAhead(client);
  const queryKey = ['app-choices', 'tasks'];
  const { queryFn } = client.getQueryCache().find({ queryKey })?.options ?? {};
  // What the answer itself holds says nobody's name, so it is marked here.
  const page = new QueryObserver(client, { queryKey, queryFn });
  const leave = page.subscribe(() => {});
  await idle(client);
  client.setQueryData(queryKey, ['of anna']);
  await signIn(null);
  await idle(client);
  expect(inside()).not.toContain('anna');
  leave();
  await signIn('ben');
  expect(inside()).not.toContain('anna');
  expect(has('app-choices', 'tasks')).toBe('success');
});

test('only new appearance changes reach the current Settings session', () => {
  const windowClient = new QueryClient();
  const settings = new QueryClient();
  const key = ['app-look'];
  windowClient.setQueryData(key, 'before');
  const stop = followAppearance(windowClient, settings);
  expect(settings.getQueryData(key)).toBeUndefined();
  windowClient.setQueryData(['app-choices', 'state'], 'private');
  windowClient.setQueryData(key, 'dark');
  expect(settings.getQueryData(key)).toBe('dark');
  expect(settings.getQueryCache().getAll()).toHaveLength(1);
  stop();
  windowClient.setQueryData(key, 'light');
  expect(settings.getQueryData(key)).toBe('dark');
});
