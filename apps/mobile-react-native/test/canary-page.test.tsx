// The invitation to desktop Canary in the whole app, and the links to it.
// Synthetic fixtures only. No real people, accounts or invitations.
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Linking } from 'react-native';
import { isCanaryLink } from '../src/connected/account/useCanaryLink';
import { goBack } from '../src/connected/shell/backSteps';
import type { Locale } from '../src/l10n';
import { active, CanaryServer, invited } from './canary-server';
import { FakeAuth, json, renderApp } from './fakes';

const LINK = 'com.tuturuuu.app.mobile://account/canary';
const press = (id: string) => fireEvent.press(screen.getByTestId(id));
const back = () => act(async () => void goBack());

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
  expect(screen.getByText('Access ends on March 1, 2027')).toBeOnTheScreen();
  expect(
    screen.getByText('Canary is only for the Mac. Nothing is installed here.')
  ).toBeOnTheScreen();
  expect(server.answers).toEqual([]);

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
  expect(await screen.findByText('No open invitation')).toBeOnTheScreen();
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
  expect(await screen.findByText('No open invitation')).toBeOnTheScreen();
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

test('a server without it shows nothing on the account', async () => {
  const server = new CanaryServer();
  server.canaryRule = () => json({}, 404);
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

  test('without the feature on this server leads to the website', async () => {
    const server = new CanaryServer();
    server.canaryRule = () => json({}, 404);
    await start(server);
    await follow(LINK);
    expect(
      await screen.findByText('Canary invitations cannot be shown here')
    ).toBeOnTheScreen();
    expect(screen.getByText('Open website')).toBeOnTheScreen();
  });
});
