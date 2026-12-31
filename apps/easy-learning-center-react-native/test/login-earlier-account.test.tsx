// The sign-in page while an earlier account is stored but not open. The real
// sign-in rules run behind it. Synthetic accounts only.
import { act, fireEvent, screen } from '@testing-library/react-native';
import { authEndpoints } from '../src/auth/auth-service';
import { OfflineError } from '../src/data/request';
import {
  anyone,
  build,
  complete,
  gate,
  json,
  KEY,
  outdated,
  refresh,
  settled,
} from './account-server';
import { FakeChallenge, renderApp } from './fakes';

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
  const t = build(outdated(), {
    ...anyone,
    [authEndpoints.otpSettings + '?client=mobile&platform=ios']: () =>
      json({ otpEnabled: true }),
    [refresh]: async (body, bearer) => {
      if (body.refresh_token === 'refresh-b') {
        return anyone[refresh]!(body, bearer);
      }
      await renewal.held;
      return json(complete());
    },
  });
  jest
    .spyOn(t.backend, 'freshAccessToken')
    .mockRejectedValueOnce(new OfflineError());
  await renderApp({ auth: t.auth, challenge });
  await screen.findByTestId('switchMode');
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

test.each([['password'], ['code']])(
  'it stays closed while the check for a %s runs',
  async (way) => {
    const challenge = new FakeChallenge();
    challenge.hold = true;
    const t = await open(challenge);
    if (way === 'code') await press('switchMode');
    await type('emailField', 'b@example.test');
    if (way === 'password') await type('passwordField', 'pw');
    await press('submitButton');
    expect(screen.getByTestId('cancelCheck')).toBeOnTheScreen();
    await t.answerRenewal();
    t.expectNobody();
    expect(screen.getByTestId('cancelCheck')).toBeOnTheScreen();
  }
);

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
    await press('submitButton');
    if (end === 'cancelled') await press('cancelCheck');
    await idle();
    expect(screen.getByTestId('submitButton')).toBeEnabled();
    challenge.hold = false;
    if (when === 'before') {
      await t.answerRenewal();
      t.expectNobody();
    }
    await press('submitButton');
    await t.answerRenewal();
    expect(t.opened()).toEqual(['b']);
    expect(t.auth.currentUser?.id).toBe('b');
    expect(t.items.get(KEY)).toContain('refresh-b');
  }
);
