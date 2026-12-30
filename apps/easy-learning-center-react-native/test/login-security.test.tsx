// Synthetic fixtures only. No real people, accounts or security check keys.
import { act, fireEvent, screen } from '@testing-library/react-native';
import { FakeAuth, FakeChallenge, renderApp, reportId } from './fakes';

const press = (testID: string) => fireEvent.press(screen.getByTestId(testID));
const type = (testID: string, text: string) =>
  fireEvent.changeText(screen.getByTestId(testID), text);

async function signIn(email: string) {
  await type('emailField', email);
  await type('passwordField', 'pw');
  await press('submitButton');
}

async function submitCode(code: string) {
  await type('mfaCodeField', code);
  await press('submitButton');
}

const needsCode = () => {
  const auth = new FakeAuth();
  auth.requireSecondFactor = true;
  return auth;
};

test('password sign-in carries a fresh token on every attempt', async () => {
  const auth = new FakeAuth();
  auth.nextResult = { status: 'failed', failure: 'securityCheck' };
  await renderApp({ auth });
  await signIn('p@example.test');
  expect(screen.getByText(/expired or was not accepted/)).toBeOnTheScreen();
  auth.nextResult = { status: 'ok' };
  await press('submitButton');
  expect(auth.tokens).toEqual(['synthetic-check-1', 'synthetic-check-2']);
  expect(await screen.findByTestId(`report-${reportId}`)).toBeOnTheScreen();
});

test('code send is checked; code verify is not', async () => {
  const challenge = new FakeChallenge();
  const { auth } = await renderApp({ challenge });
  await screen.findByTestId('switchMode');
  await press('switchMode');
  await type('emailField', 'p@example.test');
  await press('submitButton');
  await type('codeField', '123456');
  await press('submitButton');
  expect(auth.calls).toEqual([
    'send:p@example.test',
    'verify:p@example.test:123456',
  ]);
  expect(auth.tokens).toEqual(['synthetic-check-1']);
  expect(challenge.issued).toBe(1);
});

test('codes are offered only once the platform says they are on', async () => {
  const auth = new FakeAuth();
  let answer = (_on: boolean) => {};
  auth.codeSignIn = () =>
    new Promise((resolve) => {
      answer = resolve;
    });
  await renderApp({ auth });
  expect(screen.getByTestId('passwordField')).toBeOnTheScreen();
  expect(screen.queryByTestId('switchMode')).toBeNull();
  await act(async () => answer(true));
  expect(screen.getByText('Email me a sign-in code instead')).toBeOnTheScreen();
});

test.each<[string, () => Promise<boolean>]>([
  ['are off', async () => false],
  ['could not be asked about', () => Promise.reject(new Error('synthetic'))],
])('no code button when codes %s; passwords work', async (_name, answer) => {
  const auth = new FakeAuth();
  auth.codeSignIn = answer;
  await renderApp({ auth });
  await act(async () => {});
  expect(screen.queryByTestId('switchMode')).toBeNull();
  await signIn('p@example.test');
  expect(await screen.findByTestId(`report-${reportId}`)).toBeOnTheScreen();
});

test('cancelling the check sends nothing and allows a retry', async () => {
  const challenge = new FakeChallenge();
  challenge.hold = true;
  const { auth } = await renderApp({ challenge });
  await signIn('p@example.test');
  expect(screen.getByText('Running a quick security check…')).toBeOnTheScreen();
  await press('cancelCheck');
  expect(auth.calls).toEqual([]);
  expect(await screen.findByText(/Nothing was sent/)).toBeOnTheScreen();
  challenge.hold = false;
  await press('submitButton');
  expect(auth.tokens).toEqual(['synthetic-check-1']);
});

test('leaving the page during the check sends nothing', async () => {
  const challenge = new FakeChallenge();
  challenge.hold = true;
  const { auth } = await renderApp({ challenge });
  await signIn('p@example.test');
  await screen.unmount();
  await Promise.resolve();
  expect(auth.calls).toEqual([]);
});

test('a failed check never submits without a token', async () => {
  const challenge = new FakeChallenge();
  challenge.failNext = true;
  const { auth } = await renderApp({ challenge });
  await signIn('p@example.test');
  expect(auth.calls).toEqual([]);
  expect(screen.getByText(/could not finish/)).toBeOnTheScreen();
});

test('development build without Turnstile submits without token', async () => {
  const challenge = new FakeChallenge(false);
  challenge.failNext = true;
  const { auth } = await renderApp({ challenge });
  await signIn('p@example.test');
  expect(auth.tokens).toEqual([null]);
});

test('second step keeps the portal closed until the code works', async () => {
  const { auth } = await renderApp({ auth: needsCode() });
  await signIn('p@example.test');
  expect(screen.getByText('Two-step verification')).toBeOnTheScreen();
  expect(screen.getByText(/p@example.test/)).toBeOnTheScreen();
  expect(auth.currentUser).toBeNull();
  await submitCode('000000');
  expect(screen.getByText(/That code did not work/)).toBeOnTheScreen();
  expect(screen.queryByTestId(`report-${reportId}`)).toBeNull();
  await submitCode('654321');
  expect(auth.calls).toEqual([
    'password:p@example.test',
    'mfa:000000',
    'mfa:654321',
  ]);
  expect(await screen.findByTestId(`report-${reportId}`)).toBeOnTheScreen();
});

test('second step in Vietnamese', async () => {
  await renderApp({ auth: needsCode(), language: 'vi' });
  await signIn('p@example.test');
  expect(screen.getByText('Xác minh hai bước')).toBeOnTheScreen();
  expect(screen.getByText('Hủy và đăng xuất')).toBeOnTheScreen();
  await submitCode('111111');
  expect(screen.getByText(/Mã không đúng/)).toBeOnTheScreen();
});

test('cancelling the second step signs out; next account is clean', async () => {
  const { auth } = await renderApp({ auth: needsCode() });
  await signIn('a@example.test');
  await press('mfaCancel');
  expect(auth.calls.at(-1)).toBe('mfaCancel');
  expect(auth.signOuts).toBe(1);
  expect(screen.queryByText('Two-step verification')).toBeNull();
  // The first account's password is not kept for the next one.
  expect(screen.getByTestId('passwordField')).toHaveDisplayValue('');
  auth.requireSecondFactor = false;
  await signIn('b@example.test');
  expect(auth.currentUser?.email).toBe('b@example.test');
  expect(auth.calls.filter((call) => call.startsWith('mfa:'))).toEqual([]);
  expect(await screen.findByTestId(`report-${reportId}`)).toBeOnTheScreen();
});

test.each([
  ['server', 'confirmsSignOut', /could not reach the server to confirm/],
  ['device', 'forgetsSession', /could not delete the saved sign-in/],
] as const)(
  'cancelling the second step says when the %s did not finish',
  async (_name, part, message) => {
    const auth = needsCode();
    auth[part] = false;
    await renderApp({ auth });
    await signIn('p@example.test');
    await press('mfaCancel');
    expect(screen.getByText(message)).toBeOnTheScreen();
    expect(screen.getByTestId('passwordField')).toBeOnTheScreen();
  }
);

test('a sign-in that was overtaken leaves the page ready', async () => {
  const auth = new FakeAuth();
  auth.nextResult = { status: 'cancelled' };
  await renderApp({ auth });
  await signIn('p@example.test');
  expect(screen.getByTestId('submitButton')).toBeEnabled();
  expect(screen.getByTestId('passwordField')).toBeOnTheScreen();
  expect(screen.queryByText(/did not/)).toBeNull();
});

test('an unsupported second step returns to sign-in with guidance', async () => {
  const auth = needsCode();
  auth.nextMfaFailure = { status: 'failed', failure: 'mfaRequired' };
  await renderApp({ auth });
  await signIn('p@example.test');
  await submitCode('654321');
  expect(screen.getByText(/Finish it in the Tuturuuu app/)).toBeOnTheScreen();
  expect(screen.getByTestId('passwordField')).toBeOnTheScreen();
  expect(screen.queryByTestId(`report-${reportId}`)).toBeNull();
});

test.each([
  [45, /45 seconds/],
  [899, /15 minutes/],
  [23.5 * 3600, /24 hours/],
])('a wait of %i seconds is shown', async (retryAfter, message) => {
  const auth = needsCode();
  auth.nextMfaFailure = {
    status: 'failed',
    failure: 'rateLimited',
    retryAfter,
  };
  await renderApp({ auth });
  await signIn('p@example.test');
  await submitCode('654321');
  expect(screen.getByText(message)).toBeOnTheScreen();
  expect(screen.getByText('Two-step verification')).toBeOnTheScreen();
});
