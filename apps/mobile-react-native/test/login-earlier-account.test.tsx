// The sign-in page while an earlier account is stored but not open. The real
// sign-in rules run behind it. Synthetic accounts only.
import { act, fireEvent, screen } from '@testing-library/react-native';
import { PASSWORD_LOGIN_PATH } from '../src/auth/auth-service';
import { OfflineError } from '../src/data/request';
import {
  build,
  complete,
  gate,
  json,
  left,
  logout,
  refresh,
  sessionOf,
  settled,
  signInAs,
} from './account-server';
import { FakeChallenge, renderApp } from './fakes';
import { KEY, now } from './session-fixtures';

const press = (testID: string) => fireEvent.press(screen.getByTestId(testID));
const type = (testID: string, text: string) =>
  fireEvent.changeText(screen.getByTestId(testID), text);
const idle = () =>
  act(async () => {
    await settled();
  });

/** The app started without a connection, and the renewal of A is out. */
async function open(challenge: FakeChallenge) {
  const renewal = gate();
  const t = build(complete(now() - 10), {
    [PASSWORD_LOGIN_PATH]: signInAs('b'),
    [refresh]: async ({ refresh_token }) => {
      if (refresh_token === 'refresh-b') return json(sessionOf('b'));
      await renewal.held;
      return json(complete());
    },
    [logout]: left,
  });
  jest
    .spyOn(t.backend, 'freshAccessToken')
    .mockRejectedValueOnce(new OfflineError());
  await renderApp({ auth: t.auth, challenge });
  await screen.findByTestId('signInButton');
  const renewing = t.client.refreshSession();
  const answerRenewal = async () => {
    renewal.release();
    await act(async () => {
      await renewing;
    });
    await idle();
  };
  const expectNobody = () => {
    expect(t.opened()).toEqual([]);
    expect(t.auth.currentUser).toBeNull();
    expect(t.items.has(KEY)).toBe(false);
    expect(screen.getByTestId('emailField')).toBeOnTheScreen();
  };
  return { ...t, answerRenewal, expectNobody };
}

test('the earlier account opens when nobody signs in', async () => {
  const t = await open(new FakeChallenge());
  await t.answerRenewal();
  expect(t.opened()).toContain('a');
});

test('it stays closed while the check runs', async () => {
  const challenge = new FakeChallenge();
  challenge.hold = true;
  const t = await open(challenge);
  await type('emailField', 'b@example.test');
  await type('passwordField', 'pw');
  await press('signInButton');
  expect(screen.getByTestId('cancelCheck')).toBeOnTheScreen();
  await t.answerRenewal();
  t.expectNobody();
  expect(screen.getByTestId('cancelCheck')).toBeOnTheScreen();
});

test.each([
  ['cancelled', 'before'],
  ['cancelled', 'while'],
  ['failed', 'before'],
  ['failed', 'while'],
])(
  'after a %s check it stays closed when renewed %s B tries again',
  async (end, when) => {
    const challenge = new FakeChallenge();
    challenge.hold = end === 'cancelled';
    challenge.failNext = end === 'failed';
    const t = await open(challenge);
    await type('emailField', 'b@example.test');
    await type('passwordField', 'pw');
    await press('signInButton');
    if (end === 'cancelled') await press('cancelCheck');
    await idle();
    expect(screen.getByTestId('signInButton')).toBeEnabled();
    challenge.hold = false;
    if (when === 'before') {
      await t.answerRenewal();
      t.expectNobody();
    }
    await press('signInButton');
    await t.answerRenewal();
    expect(t.opened()).toEqual(['b']);
    expect(t.auth.currentUser?.id).toBe('b');
    expect(t.items.get(KEY)).toContain('refresh-b');
  }
);
