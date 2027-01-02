// Synthetic fixtures only. No real people, accounts or passwords.
import { act, fireEvent, screen } from '@testing-library/react-native';
import type { AuthFailure } from '../src/auth/auth-service';
import { KeptAdds } from '../src/data/kept-adds';
import { KeptEntries } from '../src/data/kept-entries';
import {
  FakeAuth,
  FakeChallenge,
  json,
  renderApp,
  tasksPath,
  twoWorkspaces,
  WORKSPACES_PATH,
} from './fakes';
import { FakeEntry } from './kept-entry';

const email = 'p@example.test';
const press = (id: string) => fireEvent.press(screen.getByTestId(id));
const type = (id: string, value: string) =>
  fireEvent.changeText(screen.getByTestId(id), value);

async function signIn() {
  await type('emailField', ` ${email} `);
  await type('passwordField', 'synthetic');
  await press('signInButton');
}

describe('sign-in', () => {
  test('email and password open the person’s tasks', async () => {
    const { auth } = await renderApp();
    await signIn();
    expect(auth.calls).toEqual([`password:${email}`]);
    expect(auth.tokens).toEqual(['synthetic-check-1']);
    expect(await screen.findByText('Task t-mine')).toBeOnTheScreen();
  });

  test('missing input sends nothing', async () => {
    const { auth } = await renderApp();
    await press('signInButton');
    expect(screen.getByText('Enter a valid email address.')).toBeOnTheScreen();
    expect(screen.getByText('Enter your password.')).toBeOnTheScreen();
    expect(auth.calls).toEqual([]);
  });

  test('every attempt uses a new security check', async () => {
    const auth = new FakeAuth();
    auth.nextResult = { status: 'failed', failure: 'invalidCredentials' };
    await renderApp({ auth });
    await signIn();
    expect(screen.getByTestId('signInError')).toBeOnTheScreen();
    await press('signInButton');
    expect(auth.tokens).toEqual(['synthetic-check-1', 'synthetic-check-2']);
  });

  test('a cancelled or failed check sends nothing', async () => {
    const challenge = new FakeChallenge();
    challenge.hold = true;
    const { auth } = await renderApp({ challenge });
    await signIn();
    await press('cancelCheck');
    expect(await screen.findByText(/Nothing was sent/)).toBeOnTheScreen();
    challenge.hold = false;
    challenge.failNext = true;
    await press('signInButton');
    expect(await screen.findByText(/could not finish/)).toBeOnTheScreen();
    expect(auth.calls).toEqual([]);
  });

  test.each<[AuthFailure, number | undefined, RegExp]>([
    ['invalidCredentials', undefined, /may have no password yet/],
    ['rateLimited', 30, /in 30 seconds/],
    ['rateLimited', 600, /in 10 minutes/],
    ['rateLimited', 7200, /in 2 hours/],
    ['securityCheck', undefined, /not accepted/],
    ['mfaRequired', undefined, /Only authenticator app codes/],
    ['offline', undefined, /You are offline/],
    ['unknown', undefined, /did not work/],
  ])('%s (%s) says what to do', async (failure, retryAfter, text) => {
    const auth = new FakeAuth();
    auth.nextResult = { status: 'failed', failure, retryAfter };
    await renderApp({ auth });
    await signIn();
    expect(screen.getByText(text)).toBeOnTheScreen();
    expect(screen.getByTestId('loginScreen')).toBeOnTheScreen();
  });

  test('a build without its settings cannot send a password', async () => {
    const { auth } = await renderApp({ missingConfig: ['TURNSTILE_SITE_KEY'] });
    expect(screen.getByText(/Missing: TURNSTILE_SITE_KEY/)).toBeOnTheScreen();
    await press('signInButton');
    expect(auth.calls).toEqual([]);
  });

  test('is in Vietnamese on a Vietnamese phone', async () => {
    await renderApp({ locale: 'vi' });
    expect(screen.getByText('Đăng nhập Tuturuuu')).toBeOnTheScreen();
    expect(screen.queryByText('Đừng gỡ cài đặt ứng dụng')).toBeNull();
  });
});

describe('second step', () => {
  async function waiting() {
    const auth = new FakeAuth();
    auth.requireSecondFactor = true;
    const app = await renderApp({ auth });
    await signIn();
    return app;
  }

  test('the app stays closed until the code is right', async () => {
    const { auth, backend } = await waiting();
    expect(screen.queryByTestId('passwordField')).toBeNull();
    expect(screen.getByText(new RegExp(email))).toBeOnTheScreen();
    await type('mfaCodeField', '12 34');
    await press('signInButton');
    expect(screen.getByText('Enter the 6-digit code.')).toBeOnTheScreen();
    await type('mfaCodeField', '000000');
    await press('signInButton');
    expect(screen.getByText(/That code did not work/)).toBeOnTheScreen();
    expect(backend.requests).toEqual([]);

    await type('mfaCodeField', '654 321');
    await press('signInButton');
    expect(await screen.findByText('Task t-mine')).toBeOnTheScreen();
    expect(auth.calls).toEqual([
      `password:${email}`,
      'mfa:000000',
      'mfa:654321',
    ]);
  });

  test('cancel signs out and clears the password', async () => {
    const { auth } = await waiting();
    await press('mfaCancel');
    expect(auth.signOuts).toBe(1);
    expect(screen.getByTestId('passwordField').props.value).toBe('');
  });

  test('a lost session starts again with the password', async () => {
    const { auth } = await waiting();
    auth.nextMfaFailure = { status: 'failed', failure: 'mfaRequired' };
    await type('mfaCodeField', '654321');
    await press('signInButton');
    expect(screen.getByTestId('passwordField')).toBeOnTheScreen();
    expect(screen.getByText(/Only authenticator app codes/)).toBeOnTheScreen();
  });
});

describe('signed in', () => {
  const signedIn = () => new FakeAuth({ id: 'user-1', email });

  test('opening the tasks changes nothing', async () => {
    const { backend } = await renderApp({ auth: signedIn() });
    expect(await screen.findByText('Task t-mine')).toBeOnTheScreen();
    expect(screen.queryByTestId('my-task-snooze-t-mine')).toBeNull();
    expect(backend.requests.map(({ init }) => init.method)).toEqual([
      'GET',
      'GET',
    ]);
  });

  test('switching the workspace shows only its tasks', async () => {
    await renderApp({ auth: signedIn() });
    await screen.findByText('Task t-mine');
    await press('switchWorkspace');
    await press('workspace-row-team');
    expect(await screen.findByText('Task t-team')).toBeOnTheScreen();
    expect(screen.queryByText('Task t-mine')).toBeNull();
  });

  test('home, account and sign-in omit the uninstall warning', async () => {
    const { session } = await renderApp({ auth: signedIn() });
    await screen.findByText('Task t-mine');
    const expectNoWarning = () => {
      expect(screen.queryByTestId('keptDataNotice')).toBeNull();
      expect(screen.queryByText('Do not uninstall the app')).toBeNull();
    };
    expectNoWarning();
    await press('openAccount');
    expectNoWarning();
    await act(async () => session.signOut());
    expect(screen.getByTestId('loginScreen')).toBeOnTheScreen();
    expectNoWarning();
  });

  test('sign-out asks first and leaves no task behind', async () => {
    const auth = signedIn();
    const { session } = await renderApp({ auth });
    await screen.findByText('Task t-mine');
    await press('openAccount');
    expect(screen.getByText(email)).toBeOnTheScreen();
    expect(screen.getByText('Version 1.0.0 (7)')).toBeOnTheScreen();
    await press('signOutItem');
    expect(auth.signOuts).toBe(0);
    await press('confirmSignOut');
    expect(auth.signOuts).toBe(1);
    expect(screen.getByTestId('loginScreen')).toBeOnTheScreen();
    expect(screen.queryByTestId('signInNotice')).toBeNull();
    expect(session.getSnapshot()).toMatchObject({
      user: null,
      controller: null,
    });
  });

  test('sign-out warns about an event that is not confirmed', async () => {
    const entry = new FakeEntry();
    const keptAdds = new KeptAdds(entry);
    const auth = signedIn();
    const userId = auth.currentUser?.id ?? '';
    await keptAdds.for(userId, 'mine').write(
      {
        body: JSON.stringify({
          requestId: 'id-1',
          connectionId: 'c-1',
          title: 'Review',
          description: '',
          location: '',
          start_at: '2027-01-04T02:00:00.000Z',
          end_at: '2027-01-04T03:00:00.000Z',
        }),
        calendar: { connectionId: 'c-1', name: 'Work', accountEmail: email },
        timeZone: 'UTC',
        sentAt: Date.now(),
      },
      new AbortController().signal
    );
    await renderApp({ auth, keptAdds });
    await screen.findByText('Task t-mine');
    await press('openAccount');
    await press('signOutItem');
    expect(
      await screen.findByText(/a calendar event that is not confirmed/)
    ).toBeOnTheScreen();
    expect(screen.getByText('Delete and sign out')).toBeOnTheScreen();
    expect(entry.value).not.toBeNull();
    await press('confirmSignOut');
    expect(await keptAdds.unsaved(userId)).toEqual([]);
    expect(entry.value).toBeNull();
  });

  test('sign-out warns about habit entries that are not sent', async () => {
    const entry = new FakeEntry();
    const keptEntries = new KeptEntries(entry);
    const auth = signedIn();
    const userId = auth.currentUser?.id ?? '';
    await keptEntries.for(userId, 'mine').add({
      key: 'id-1',
      habitId: 'habit-1',
      content: {
        entryDate: '2027-01-04',
        values: { value: 1 },
        note: null,
        tags: [],
      },
      loggedAt: '2027-01-04T02:00:00.000Z',
    });
    await renderApp({ auth, keptEntries });
    await screen.findByText('Task t-mine');
    await press('openAccount');
    await press('signOutItem');
    expect(
      await screen.findByText(/habit entries that are not sent yet/)
    ).toBeOnTheScreen();
    await press('confirmSignOut');
    expect(await keptEntries.unsaved(userId)).toEqual([]);
    expect(entry.value).toBeNull();
  });

  test('sign-out waits while it sends, and can be cancelled', async () => {
    const keptEntries = new KeptEntries(new FakeEntry());
    const auth = signedIn();
    const userId = auth.currentUser?.id ?? '';
    await keptEntries.for(userId, 'team').add({
      key: 'id-1',
      habitId: 'habit-1',
      content: {
        entryDate: '2027-01-04',
        values: { value: 1 },
        note: null,
        tags: [],
      },
      loggedAt: '2027-01-04T02:00:00.000Z',
    });
    const backend = twoWorkspaces();
    const silent = new Proxy(backend, {
      get: (target, name) =>
        name === 'fetch'
          ? (url: string, init: RequestInit) =>
              url.includes('/habit-trackers')
                ? new Promise<never>(() => {})
                : target.fetch(url, init)
          : Reflect.get(target, name),
    });
    await renderApp({ auth, backend: silent, keptEntries });
    await screen.findByText('Task t-mine');
    await press('openAccount');
    await press('signOutItem');
    expect(
      await screen.findByText(/Saving what only this phone has/)
    ).toBeOnTheScreen();
    await press('confirmSignOut');
    expect(auth.signOuts).toBe(0);
    await fireEvent.press(screen.getByText('Cancel'));
    expect(screen.queryByText('Sign out?')).toBeNull();
    expect(await keptEntries.unsaved(userId)).toEqual(['habitsEntriesKept']);
  });

  test('a cancel while the phone is read keeps the question closed', async () => {
    const entry = new FakeEntry();
    const keptEntries = new KeptEntries(entry);
    const auth = signedIn();
    const userId = auth.currentUser?.id ?? '';
    await keptEntries.for(userId, 'team').add({
      key: 'id-1',
      habitId: 'habit-1',
      content: {
        entryDate: '2027-01-04',
        values: { value: 1 },
        note: null,
        tags: [],
      },
      loggedAt: '2027-01-04T02:00:00.000Z',
    });
    const backend = twoWorkspaces();
    const fetch = jest.spyOn(backend, 'fetch');
    await renderApp({ auth, backend, keptEntries });
    await screen.findByText('Task t-mine');
    await press('openAccount');
    fetch.mockClear();
    const value = entry.value;
    let answer = (_: string | null) => {};
    const read = jest
      .spyOn(entry, 'get')
      .mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await press('signOutItem');
    expect(read).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByText('Cancel'));
    await act(async () => answer(value));
    expect(screen.queryByText('Sign out?')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    expect(await keptEntries.unsaved(userId)).toEqual(['habitsEntriesKept']);
  });

  test.each([
    ['confirmsSignOut', /server could not be reached/],
    ['forgetsSession', /could not delete the saved sign-in/],
  ] as const)('sign-out without %s is reported', async (part, text) => {
    const auth = signedIn();
    auth[part] = false;
    const { session } = await renderApp({ auth });
    await screen.findByText('Task t-mine');
    await act(async () => session.signOut());
    expect(screen.getByText(text)).toBeOnTheScreen();
  });

  test('a refused session returns to sign-in', async () => {
    const auth = signedIn();
    const backend = twoWorkspaces();
    backend.routes[WORKSPACES_PATH] = () => json({}, 401);
    await renderApp({ auth, backend });
    expect(await screen.findByText(/Your session ended/)).toBeOnTheScreen();
    expect(auth.signOuts).toBe(1);
  });

  test('another account never sees the earlier one’s tasks', async () => {
    const auth = signedIn();
    const backend = twoWorkspaces();
    await renderApp({ auth, backend });
    await screen.findByText('Task t-mine');
    backend.routes[tasksPath('mine', true)] = () => json({}, 500);
    await act(async () => auth.emit({ id: 'user-2', email: 'q@example.test' }));
    expect(screen.queryByText('Task t-mine')).toBeNull();
  });
});
