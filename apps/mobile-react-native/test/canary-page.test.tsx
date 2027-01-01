// The invitation to desktop Canary in the whole app, and the links to it.
// Synthetic fixtures only. No real people, accounts or invitations.
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Linking } from 'react-native';
import { isCanaryLink } from '../src/connected/account/useCanaryLink';
import { goBack } from '../src/connected/shell/backSteps';
import type { Locale } from '../src/l10n';
import { active, CanaryServer, invited } from './canary-server';
import { FakeAuth, json, renderApp } from './fakes';

const LINK = 'com.tuturuuu.app.mobile://account/canary';
const press = (id: string) => fireEvent.press(screen.getByTestId(id));
const back = () => act(async () => void goBack());

/** Once the page has read the server, and not before. */
const ready = () =>
  waitFor(() => {
    const buttons = screen.queryAllByTestId(/^canary-(accept|decline|leave)$/);
    for (const button of buttons) expect(button).toBeEnabled();
  });

let follow: (url: string) => Promise<void>;
let first: string | null;
beforeEach(() => {
  first = null;
  const listeners = new Set<(event: { url: string }) => void>();
  follow = (url) =>
    act(async () => {
      for (const listener of listeners) listener({ url });
    });
  jest.spyOn(Linking, 'getInitialURL').mockImplementation(async () => first);
  jest.spyOn(Linking, 'addEventListener').mockImplementation(((
    _: string,
    listener: (event: { url: string }) => void
  ) => {
    listeners.add(listener);
    return { remove: () => listeners.delete(listener) };
  }) as unknown as typeof Linking.addEventListener);
});
afterEach(() => jest.restoreAllMocks());

async function start(server = new CanaryServer(), locale: Locale = 'en') {
  const auth = new FakeAuth({ id: 'user-1', email: 'p@example.test' });
  await renderApp({ auth, backend: server, locale });
  await screen.findByText('Task t-mine');
  return { server, auth };
}

async function open(server?: CanaryServer, locale?: Locale) {
  const app = await start(server, locale);
  await press('openAccount');
  await fireEvent.press(await screen.findByTestId('openCanary'));
  await screen.findByTestId('canaryPage');
  await ready();
  return app;
}

test('is found from the account, and accepted there', async () => {
  const { server } = await start();
  expect(await screen.findByTestId('account-news')).toBeOnTheScreen();
  expect(
    screen.getByLabelText('Account, You have an invitation')
  ).toBeOnTheScreen();
  await press('openAccount');
  await fireEvent.press(await screen.findByTestId('openCanary'));
  expect(
    await screen.findByText('Answer by January 8, 2027')
  ).toBeOnTheScreen();
  expect(
    screen.getByText('The invitation ends on March 1, 2027')
  ).toBeOnTheScreen();
  expect(
    screen.getByText('Canary is only for the Mac. Nothing is installed here.')
  ).toBeOnTheScreen();
  expect(server.answers).toEqual([]);

  await ready();
  await press('canary-accept');
  expect(await screen.findByTestId('canary-leave')).toBeOnTheScreen();
  expect(screen.queryByTestId('canary-accept')).toBeNull();
  await back();
  expect(screen.getByText('You have access')).toBeOnTheScreen();
  await back();
  expect(screen.queryByTestId('account-news')).toBeNull();
});

test('is declined, and then there is nothing to show', async () => {
  const { server } = await open();
  await press('canary-decline');
  expect(
    await screen.findByText('This invitation is no longer open')
  ).toBeOnTheScreen();
  expect(server.answers).toHaveLength(1);
  await back();
  expect(screen.queryByTestId('openCanary')).toBeNull();
});

test('leaving asks first', async () => {
  const server = new CanaryServer();
  server.invitation = active();
  server.access = 'invitation';
  await open(server);
  await press('canary-leave');
  expect(screen.getByText('Leave Canary?')).toBeOnTheScreen();
  await fireEvent.press(screen.getByText('Cancel'));
  expect(server.answers).toEqual([]);
  await press('canary-leave');
  await press('canary-leave-confirm');
  expect(
    await screen.findByText('This invitation is no longer open')
  ).toBeOnTheScreen();
  expect(server.answers).toMatchObject([{ action: 'leave' }]);
});

test('says when another device was faster', async () => {
  const { server } = await open();
  server.invitation = active();
  await press('canary-decline');
  expect(await screen.findByTestId('canary-problem')).toBeOnTheScreen();
  expect(screen.getByTestId('canary-leave')).toBeOnTheScreen();
});

test('says when Canary is paused, and can still be declined', async () => {
  const server = new CanaryServer();
  server.invitation = invited({ available: false, actions: ['decline'] });
  await open(server);
  expect(screen.getByTestId('canary-paused')).toBeOnTheScreen();
  expect(screen.queryByTestId('canary-accept')).toBeNull();
  expect(screen.getByTestId('canary-decline')).toBeOnTheScreen();
});

test('leads to the website for a state from a later version', async () => {
  const server = new CanaryServer();
  server.invitation = invited({ state: 'queued', actions: ['accept'] });
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  await open(server);
  expect(screen.queryByTestId('canary-accept')).toBeNull();
  await press('canary-web');
  expect(openURL).toHaveBeenCalledWith(
    'https://platform.example.test/en/account/canary'
  );
});

test('a team member without an invitation has access', async () => {
  const server = new CanaryServer();
  server.invitation = null;
  server.access = 'team';
  await open(server);
  expect(screen.getByText('You have access')).toBeOnTheScreen();
  expect(screen.queryByTestId('canary-leave')).toBeNull();
});

test.each([403, 404])('%d shows nothing on the account', async (status) => {
  const server = new CanaryServer();
  server.canaryRule = () => json({}, status);
  await start(server);
  expect(screen.queryByTestId('account-news')).toBeNull();
  await press('openAccount');
  await screen.findByText('Robin');
  expect(screen.queryByTestId('openCanary')).toBeNull();
});

test('is in Vietnamese', async () => {
  await open(undefined, 'vi');
  expect(screen.getByTestId('canary-accept')).toBeOnTheScreen();
  expect(screen.queryByText('Accept')).toBeNull();
  expect(screen.getByText(/8 tháng 1/)).toBeOnTheScreen();
});

test.each([
  ['paused', active({ available: false }), 'You accepted the invitation'],
  ['not said', active(), 'You accepted the invitation'],
  [
    'unknown',
    invited({ state: 'queued', actions: [] }),
    'This version cannot show this invitation',
  ],
])('claims no access when it is %s', async (_, invitation, text) => {
  const server = new CanaryServer();
  server.invitation = invitation;
  await start(server);
  await press('openAccount');
  expect(await screen.findByText(text)).toBeOnTheScreen();
  await press('openCanary');
  expect(await screen.findByTestId('canaryPage')).toBeOnTheScreen();
  await ready();
  expect(screen.getByText(text)).toBeOnTheScreen();
  expect(screen.queryByText('You have access')).toBeNull();
  expect(screen.queryByText(/You can use Canary on your Mac/)).toBeNull();
});

describe('the invitation that the notice was about', () => {
  test.each([
    ['replaced', invited({ id: 'invitation-2' })],
    ['gone', null],
  ])('says that it is closed when it is %s', async (_, now) => {
    const { server } = await start();
    await press('openAccount');
    await screen.findByTestId('openCanary');
    server.invitation = now;
    await press('openCanary');
    expect(
      await screen.findByText('This invitation is no longer open')
    ).toBeOnTheScreen();
    for (const answer of ['accept', 'decline', 'leave']) {
      expect(screen.queryByTestId(`canary-${answer}`)).toBeNull();
    }
    expect(server.answers).toEqual([]);
    await back();
    if (!now) return;
    // The new one has a notice of its own.
    await press('openCanary');
    await ready();
    await press('canary-decline');
    expect(server.answers).toMatchObject([{ id: 'invitation-2' }]);
  });

  test('cannot be answered before the server was read again', async () => {
    const { server } = await start();
    await press('openAccount');
    await screen.findByTestId('openCanary');
    let arrive = () => {};
    const late = new Promise<void>((resolve) => {
      arrive = resolve;
    });
    server.canaryRule = async (_, next) => {
      await late;
      return next();
    };
    await press('openCanary');
    expect(screen.getByTestId('canary-accept')).toBeDisabled();
    await press('canary-accept');
    expect(server.answers).toEqual([]);
    await act(async () => arrive());
    await ready();
    await press('canary-accept');
    expect(server.answers).toHaveLength(1);
  });
});

/** Only a server without the invitations leads to the website. */
const leadsToWebsite = (status: number) => {
  const button = screen.queryByText('Open website');
  if (status === 404) expect(button).toBeOnTheScreen();
  else expect(button).toBeNull();
};

test.each([403, 404])('%d to an answer hides everything', async (status) => {
  const { server } = await open();
  server.canaryRule = () => json({}, status);
  await press('canary-accept');
  expect(
    await screen.findByText('Canary invitations cannot be shown here')
  ).toBeOnTheScreen();
  expect(screen.queryByTestId('canary-accept')).toBeNull();
  leadsToWebsite(status);
  await back();
  expect(screen.queryByTestId('openCanary')).toBeNull();
  await back();
  expect(screen.queryByTestId('account-news')).toBeNull();
});

test('another account does not see it', async () => {
  const { auth } = await open();
  await act(async () => auth.emit({ id: 'user-2', email: 'q@example.test' }));
  expect(await screen.findByText('Task t-mine')).toBeOnTheScreen();
  expect(screen.queryByTestId('canaryPage')).toBeNull();
  expect(screen.queryByTestId('account-news')).toBeNull();
});

describe('a link', () => {
  test.each([
    ['https://tuturuuu.com/account/canary', true],
    ['https://tuturuuu.com/en/account/canary', true],
    ['https://tuturuuu.com/vi/account/canary/', true],
    ['https://tuturuuu.com/account/canary?action=accept#x', true],
    [LINK, true],
    [`${LINK}?id=invitation-1`, true],
    ['http://tuturuuu.com/account/canary', false],
    ['https://tuturuuu.com.example.test/account/canary', false],
    ['https://example.test/https://tuturuuu.com/account/canary', false],
    ['https://tuturuuu.com@example.test/account/canary', false],
    ['https://tuturuuu.com/account/canary/accept', false],
    ['https://tuturuuu.com/account/canaryx', false],
    ['https://tuturuuu.com/fr/account/canary', false],
    ['other.app://account/canary', false],
    ['', false],
    [null, false],
  ])('%s: %s', (url, expected) => {
    expect(isCanaryLink(url)).toBe(expected);
  });

  test('opens the page, and answers nothing', async () => {
    const { server } = await start();
    await follow(`${LINK}?action=accept&id=invitation-1`);
    expect(await screen.findByTestId('canary-accept')).toBeOnTheScreen();
    expect(server.answers).toEqual([]);
    for (const { url } of server.canaryRequests) {
      expect(url).not.toContain('?');
    }
    await back();
    expect(screen.queryByTestId('canaryPage')).toBeNull();
    expect(screen.getByText('Task t-mine')).toBeOnTheScreen();
  });

  test('that came before the sign-in is followed after it', async () => {
    first = LINK;
    const server = new CanaryServer();
    const auth = new FakeAuth();
    await renderApp({ auth, backend: server });
    expect(screen.queryByTestId('canaryPage')).toBeNull();
    expect(server.canaryRequests).toEqual([]);
    await act(async () => auth.emit({ id: 'user-1', email: 'p@example.test' }));
    expect(await screen.findByTestId('canary-accept')).toBeOnTheScreen();
  });

  test('keeps what was typed on the page under it', async () => {
    await start();
    await press('openAccount');
    await screen.findByText('Robin');
    await press('openProfile');
    await fireEvent.changeText(
      screen.getByTestId('profile-displayName'),
      'Typed'
    );
    await follow(LINK);
    expect(await screen.findByTestId('canary-accept')).toBeOnTheScreen();
    await back();
    expect(screen.getByTestId('profile-displayName').props.value).toBe('Typed');
  });

  test('reads the server again each time', async () => {
    const { server } = await start();
    await follow(LINK);
    await ready();
    const { length } = server.canaryRequests;
    server.invitation = invited({ id: 'invitation-2' });
    await follow(LINK);
    await waitFor(() =>
      expect(server.canaryRequests.length).toBeGreaterThan(length)
    );
    await ready();
    // It names no invitation, so the page shows whichever is open.
    await press('canary-decline');
    expect(server.answers).toMatchObject([{ id: 'invitation-2' }]);
  });

  test('covers the list of workspaces, which keeps what was typed', async () => {
    await start();
    await press('switchWorkspace');
    const search = await screen.findByPlaceholderText('Search workspaces');
    await fireEvent.changeText(search, 'Per');
    await follow(LINK);
    expect(await screen.findByTestId('canary-accept')).toBeOnTheScreen();
    expect(screen.queryByPlaceholderText('Search workspaces')).toBeNull();
    await back();
    expect(screen.getByPlaceholderText('Search workspaces').props.value).toBe(
      'Per'
    );
  });

  test.each([403, 404])('shows no invitation after %d', async (status) => {
    const server = new CanaryServer();
    server.canaryRule = () => json({}, status);
    await start(server);
    await follow(LINK);
    expect(
      await screen.findByText('Canary invitations cannot be shown here')
    ).toBeOnTheScreen();
    leadsToWebsite(status);
  });
});
