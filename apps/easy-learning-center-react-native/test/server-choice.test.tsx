// Production and staging behind one sign-in. Synthetic accounts only.
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import {
  CHILDREN_PATH,
  DEVICE_REMOVE_PATH,
  DEVICES_PATH,
  NOTICES_PATH,
  NOTICES_READ_PATH,
  ParentApi,
  type Server,
  SERVERS_PATH,
} from '../src/data/parent-api';
import type { Language } from '../src/l10n/strings';
import { themes } from '../src/ui/theme';
import {
  apiFor,
  childA,
  childB,
  childRoutes,
  FakeAuth,
  FakeBackend,
  FakePush,
  json,
  measureTabs,
  noticeIds,
  noticesJson,
  parent,
  renderApp,
  reportId,
  status,
} from './fakes';

const both: Server[] = ['production', 'staging'];

/** One linked child, named after the center. */
function center(name: string, from?: Server) {
  const child = from === 'staging' ? childB : childA;
  const done = () => json({ ok: true });
  return new FakeBackend(
    {
      [CHILDREN_PATH]: () => json({ children: [{ id: child, name }] }),
      [NOTICES_PATH]: () => json(noticesJson()),
      ...childRoutes(child),
      [NOTICES_READ_PATH]: done,
      [DEVICES_PATH]: done,
      [DEVICE_REMOVE_PATH]: done,
    },
    from
  );
}

/** The app with both centers. `chosen` is the account that chose staging. */
async function open(
  options: {
    servers?: Server[] | number;
    chosen?: string | null;
    auth?: FakeAuth;
    push?: FakePush;
    language?: Language;
    staging?: FakeBackend;
  } = {}
) {
  const production = center('Real child', 'production');
  const staging = options.staging ?? center('Sample child', 'staging');
  let answer = options.servers ?? both;
  production.routes[SERVERS_PATH] = () =>
    typeof answer === 'number' ? status(answer) : json({ servers: answer });
  const store = { account: options.chosen ?? null };
  const app = await renderApp({
    auth: options.auth ?? new FakeAuth(parent),
    backend: production,
    push: options.push,
    language: options.language,
    choice: {
      list: () => apiFor(production).servers(),
      staging: new ParentApi({
        apiBase: 'https://api.example.test',
        token: async () => 'token-1',
        fetch: staging.fetch,
        server: 'staging',
      }),
      stagingFor: () => store.account,
      setStagingFor: (account) => {
        store.account = account;
      },
    },
  });
  await act(async () => {});
  return {
    ...app,
    production,
    staging,
    store,
    allow: (servers: Server[] | number) => {
      answer = servers;
    },
  };
}

const press = async (id: string) =>
  fireEvent.press(await screen.findByTestId(id));
const wishes = (backend: FakeBackend) => [
  ...new Set(
    backend.requests.map(({ init }) =>
      new Headers(init.headers).get('x-easy-server')
    )
  ),
];
const paths = (backend: FakeBackend) =>
  backend.requests.map(({ path }) => path);

async function toStaging() {
  await press('accountMenu');
  await press('server-staging');
  await press('confirmSwitch');
  await screen.findByText('Sample child');
}

describe('the choice in Settings', () => {
  test.each<[string, Server[] | number]>([
    ['may only use production', ['production']],
    ['meets a server without the choice', 404],
    ['cannot be asked about', 503],
  ])('is hidden for an account that %s', async (_, servers) => {
    const { production } = await open({ servers });
    await press('accountMenu');
    expect(screen.queryByTestId('server-staging')).toBeNull();
    expect(screen.queryByTestId('stagingBar')).toBeNull();
    // Requests stay as they are in an app without the choice.
    expect(wishes(production)).toEqual([null]);
  });

  test('switches after a question, and back', async () => {
    const { production, staging, store } = await open();
    await press('accountMenu');
    await press('server-production');
    expect(screen.queryByTestId('confirmSwitch')).toBeNull();
    await press('server-staging');
    expect(await screen.findByText('Switch to Staging?')).toBeOnTheScreen();
    await press('cancelSwitch');
    expect(staging.requests).toEqual([]);
    await press('server-staging');
    await press('confirmSwitch');

    expect(await screen.findByText('Sample child')).toBeOnTheScreen();
    expect(screen.queryByText('Real child')).toBeNull();
    expect(screen.getByTestId('stagingNotice')).toHaveTextContent('Staging');
    expect(wishes(staging)).toEqual(['staging']);
    expect(store.account).toBe(parent.id);

    const before = production.requests.length;
    await press('accountMenu');
    await press('server-production');
    await press('confirmSwitch');
    expect(await screen.findByText('Real child')).toBeOnTheScreen();
    expect(screen.queryByText('Sample child')).toBeNull();
    expect(screen.queryByTestId('stagingBar')).toBeNull();
    expect(production.requests.length).toBeGreaterThan(before);
    expect(wishes(production)).toEqual([null]);
    expect(store.account).toBeNull();
  });

  test('is kept for the same account only', async () => {
    const same = await open({ chosen: parent.id });
    expect(await screen.findByText('Sample child')).toBeOnTheScreen();
    expect(paths(same.production)).toEqual([SERVERS_PATH]);
    await act(async () =>
      same.auth.emit({ id: 'parent-other', email: 'other@example.test' })
    );
    expect(await screen.findByText('Real child')).toBeOnTheScreen();
    expect(screen.queryByTestId('stagingBar')).toBeNull();
    await screen.unmount();

    const other = await open({ chosen: 'parent-other' });
    expect(await screen.findByText('Real child')).toBeOnTheScreen();
    expect(other.staging.requests).toEqual([]);
    expect(other.store.account).toBeNull();
  });

  test('an account made for testing opens staging by itself', async () => {
    const { store, production } = await open({ servers: ['staging'] });
    expect(await screen.findByText('Sample child')).toBeOnTheScreen();
    expect(screen.getByTestId('stagingBar')).toBeOnTheScreen();
    expect(store.account).toBe(parent.id);
    await press('accountMenu');
    expect(screen.queryByTestId('server-production')).toBeNull();
    expect(paths(production)).not.toContain(DEVICES_PATH);
  });
});

describe('answers', () => {
  test.each([
    ['names no center', undefined],
    ['names production', 'production'],
  ])('staging shows nothing when one %s', async (_, from) => {
    const staging = center('Wrong child');
    staging.from = from;
    await open({ chosen: parent.id, staging });
    expect(await screen.findByText(/unavailable right now/)).toBeOnTheScreen();
    expect(screen.queryByText('Wrong child')).toBeNull();
    await measureTabs();
    await press('tab-notifications');
    expect(screen.queryByTestId('markAllRead')).toBeNull();
    // Nothing was read, so nothing can be marked in the wrong center.
    expect(paths(staging)).not.toContain(NOTICES_READ_PATH);
  });

  test('production shows nothing from staging', async () => {
    const backend = center('Sample child', 'staging');
    await expect(apiFor(backend).children()).rejects.toMatchObject({
      failure: 'unavailable',
    });
  });

  test('a late one never shows after a switch', async () => {
    const { production, session } = await open();
    const { controller } = session.getSnapshot();
    const list = production.routes[CHILDREN_PATH]?.();
    let release = () => {};
    production.routes[CHILDREN_PATH] = () =>
      new Promise((resolve) => {
        release = () => resolve(list ?? status(404));
      });
    let late: Promise<void> | undefined;
    await act(async () => {
      late = controller?.refresh();
    });
    await toStaging();
    await act(async () => {
      release();
      await late;
    });
    expect(screen.getByText('Sample child')).toBeOnTheScreen();
    expect(screen.queryByText('Real child')).toBeNull();
    expect(controller?.getSnapshot().children).toEqual([]);
  });

  test('marks as read go to the center the notice came from', async () => {
    const { production, staging } = await open({ chosen: parent.id });
    await measureTabs();
    await press('tab-notifications');
    await press(`notice-${noticeIds.announcement}`);
    expect(paths(staging)).toContain(NOTICES_READ_PATH);
    expect(paths(production)).toEqual([SERVERS_PATH]);
  });
});

describe('an account that may not use staging any more', () => {
  test('is told so and goes back by itself only when asked', async () => {
    const { store } = await open({
      chosen: parent.id,
      servers: ['production'],
    });
    expect(await screen.findByTestId('stagingRefused')).toBeOnTheScreen();
    expect(screen.queryByText('Sample child')).toBeNull();
    expect(screen.queryByText('Real child')).toBeNull();
    await press('useProduction');
    expect(await screen.findByText('Real child')).toBeOnTheScreen();
    expect(store.account).toBeNull();
  });

  test('learns it on returning to the app', async () => {
    const listeners = new Set<(state: AppStateStatus) => void>();
    const listen = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_event, listener) => {
        const change = listener as (state: AppStateStatus) => void;
        listeners.add(change);
        return { remove: () => listeners.delete(change) } as ReturnType<
          typeof AppState.addEventListener
        >;
      });
    try {
      const { allow } = await open({ chosen: parent.id });
      await screen.findByText('Sample child');
      allow(['production']);
      for (const state of ['background', 'active'] as const) {
        await act(async () => {
          for (const listener of [...listeners]) listener(state);
        });
      }
      expect(await screen.findByTestId('stagingRefused')).toBeOnTheScreen();
    } finally {
      // React Native's own stand-in is a mock too, and a restore would empty it.
      listen.mockImplementation(
        () =>
          ({ remove: () => {} }) as ReturnType<typeof AppState.addEventListener>
      );
    }
  });

  test('can leave staging while the server cannot be asked', async () => {
    await open({ chosen: parent.id, servers: 503 });
    await screen.findByText('Sample child');
    await press('accountMenu');
    await press('server-production');
    await press('confirmSwitch');
    expect(await screen.findByText('Real child')).toBeOnTheScreen();
  });
});

describe('alerts', () => {
  test('stay with production while staging is on screen', async () => {
    const push = new FakePush('granted');
    const { production, staging } = await open({ push });
    await waitFor(() => expect(paths(production)).toContain(DEVICES_PATH));
    await toStaging();
    expect(paths(staging)).not.toContain(DEVICES_PATH);
    expect(paths(production)).not.toContain(DEVICE_REMOVE_PATH);
    expect(push.forgotten).toBe(0);
    await measureTabs();
    await press('tab-notifications');
    expect(screen.queryByTestId('alerts')).toBeNull();
  });

  test('a tapped one asks before it opens production', async () => {
    const push = new FakePush('granted');
    const { store } = await open({ push, chosen: parent.id });
    await screen.findByText('Sample child');
    await act(async () => push.tap());
    expect(
      await screen.findByText(
        'This alert is from Production. Switch to see it.'
      )
    ).toBeOnTheScreen();
    await press('cancelSwitch');
    expect(store.account).toBe(parent.id);
    await act(async () => push.tap());
    await press('confirmSwitch');
    expect(await screen.findByTestId('inbox')).toBeOnTheScreen();
    expect(screen.queryByTestId('stagingBar')).toBeNull();
    expect(store.account).toBeNull();
  });

  test.each(['granted', 'denied', 'ask'] as const)(
    'signing out in staging ends them on a phone whose permission is "%s"',
    async (permission) => {
      const push = new FakePush(permission);
      const { auth, production, staging, session, store } = await open({
        push,
        chosen: parent.id,
      });
      await act(async () => session.signOut());
      const removed = production.requests.filter(
        ({ path }) => path === DEVICE_REMOVE_PATH
      );
      expect(removed.map(({ init }) => JSON.parse(String(init.body)))).toEqual([
        { token: push.device },
      ]);
      expect(push.forgotten).toBe(1);
      expect(paths(staging)).not.toContain(DEVICE_REMOVE_PATH);
      expect(auth.signOuts).toBe(1);
      expect(store.account).toBeNull();
      expect(
        await screen.findByRole('header', { name: 'Sign in' })
      ).toBeOnTheScreen();
      expect(screen.queryByTestId('stagingBar')).toBeNull();
    }
  );

  test('end on the phone when it gives no token', async () => {
    const push = new FakePush('granted');
    push.token = () => Promise.reject(new Error('synthetic'));
    const { auth, production, session } = await open({
      push,
      chosen: parent.id,
    });
    await act(async () => session.signOut());
    expect(push.forgotten).toBe(1);
    expect(paths(production)).not.toContain(DEVICE_REMOVE_PATH);
    expect(auth.signOuts).toBe(1);
  });

  test('end on the phone when the server does not answer', async () => {
    const push = new FakePush('granted');
    const { auth, production, session } = await open({
      push,
      chosen: parent.id,
    });
    production.routes[DEVICE_REMOVE_PATH] = () => status(503);
    await act(async () => session.signOut());
    expect(paths(production)).toContain(DEVICE_REMOVE_PATH);
    expect(push.forgotten).toBe(1);
    expect(auth.signOuts).toBe(1);
  });

  test('a token that comes after the sign-out is not used', async () => {
    const push = new FakePush('granted');
    let answer = () => {};
    push.token = () =>
      new Promise((resolve) => {
        answer = () => resolve({ token: push.device, platform: 'ios' });
      });
    const { auth, production, session } = await open({
      push,
      chosen: parent.id,
    });
    jest.useFakeTimers();
    try {
      await act(async () => {
        const leaving = session.signOut();
        await jest.advanceTimersByTimeAsync(500);
        await leaving;
      });
    } finally {
      jest.useRealTimers();
    }
    expect(push.forgotten).toBe(1);
    expect(auth.signOuts).toBe(1);
    const asked = production.requests.length;
    await act(async () => answer());
    expect(production.requests).toHaveLength(asked);
    expect(push.forgotten).toBe(1);
  });

  test('end after a return to production that could not register the phone', async () => {
    const push = new FakePush('granted');
    const { production, session } = await open({ push });
    await waitFor(() => expect(paths(production)).toContain(DEVICES_PATH));
    await toStaging();
    production.routes[DEVICES_PATH] = () => status(503);
    await press('accountMenu');
    await press('server-production');
    await press('confirmSwitch');
    await screen.findByText('Real child');
    await waitFor(() =>
      expect(
        paths(production).filter((path) => path === DEVICES_PATH)
      ).toHaveLength(2)
    );
    await act(async () => session.signOut());
    expect(paths(production)).toContain(DEVICE_REMOVE_PATH);
    expect(push.forgotten).toBe(1);
  });
});

describe('the mark', () => {
  test.each([
    ['en', 'Staging', 'Server: Staging'],
    ['vi', 'Thử nghiệm', 'Máy chủ: Thử nghiệm'],
  ] as const)('is above every page and dialog in %s', async (...row) => {
    const [language, text, label] = row;
    await open({ chosen: parent.id, language });
    const marked = () => {
      expect(screen.getByTestId('stagingNotice')).toHaveTextContent(text);
      expect(screen.getByLabelText(label)).toBeOnTheScreen();
    };
    await screen.findByText('Sample child');
    marked();
    await press(`report-${reportId}`);
    await screen.findByTestId('closePage');
    marked();
    await press('closePage');
    await measureTabs();
    for (const tab of ['grades', 'invoices', 'notifications']) {
      await press(`tab-${tab}`);
      marked();
    }
    await press('accountMenu');
    marked();
    await press('theme-dark');
    expect(screen.getByTestId('stagingBar')).toHaveStyle({
      backgroundColor: themes.dark.colors.tertiaryContainer,
    });
    await press('signOutItem');
    await screen.findByTestId('confirmSignOut');
    marked();
  });

  test('is not on the sign-in page, and a start there ends the choice', async () => {
    const { auth, store } = await open({
      auth: new FakeAuth(null),
      chosen: parent.id,
    });
    expect(
      await screen.findByRole('header', { name: 'Sign in' })
    ).toBeOnTheScreen();
    expect(screen.queryByTestId('stagingBar')).toBeNull();
    expect(store.account).toBeNull();
    await act(async () => auth.emit(parent));
    expect(await screen.findByText('Real child')).toBeOnTheScreen();
  });
});
