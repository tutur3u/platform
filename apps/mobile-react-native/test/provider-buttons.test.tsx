// Synthetic fixtures only. No real people, accounts or tokens.
import { act, fireEvent, screen } from '@testing-library/react-native';
import type { AuthFailure, AuthResult } from '../src/auth/auth-service';
import { en, vi } from '../src/l10n';
import { availabilityFor, FakeAuth, json, renderApp } from './fakes';

jest.mock('../src/auth/native-provider-sign-in', () => {
  const { Pressable } = jest.requireActual('react-native');
  const AppleButton = ({
    enabled,
    onButtonPress,
    ...props
  }: {
    enabled: boolean;
    onButtonPress: () => void;
  }) => <Pressable {...props} disabled={!enabled} onPress={onButtonPress} />;
  return {
    nativeAppleButton: () => AppleButton,
    nativeProviderSignIn: () => null,
  };
});

const google = 'signInWithGoogle';
const apple = 'signInWithApple';
const press = (id: string) => fireEvent.press(screen.getByTestId(id));

async function open(
  options: Omit<
    NonNullable<Parameters<typeof renderApp<FakeAuth>>[0]>,
    'providers'
  > & {
    enabled?: () => boolean;
    supported?: ('google' | 'apple')[];
  } = {}
) {
  const { enabled = () => true, supported, ...rest } = options;
  const { availability, server } = availabilityFor(
    () => json({ otpEnabled: false, providerLoginEnabled: enabled() }),
    supported
  );
  const app = await renderApp({ ...rest, providers: availability });
  await act(async () => undefined);
  return { ...app, server };
}

test('both buttons appear once the server allows them', async () => {
  const { server } = await open();
  expect(screen.getByRole('button', { name: en.authContinueWithGoogle })).toBe(
    screen.getByTestId(google)
  );
  expect(screen.getByTestId(apple)).toBeOnTheScreen();
  expect(server.requests).toHaveLength(1);
});

test('without a yes there is only email and password', async () => {
  const { auth } = await open({ enabled: () => false });
  expect(screen.queryByTestId(google)).toBeNull();
  expect(screen.queryByTestId(apple)).toBeNull();
  await fireEvent.changeText(
    screen.getByTestId('emailField'),
    'p@example.test'
  );
  await fireEvent.changeText(screen.getByTestId('passwordField'), 'synthetic');
  await press('signInButton');
  expect(auth.calls).toEqual(['password:p@example.test']);
});

test('a phone without Apple sign-in shows Google only', async () => {
  await open({ supported: ['google'] });
  expect(screen.getByTestId(google)).toBeOnTheScreen();
  expect(screen.queryByTestId(apple)).toBeNull();
});

test.each([google, apple])('%s opens the person’s tasks', async (id) => {
  const { auth } = await open();
  await press(id);
  expect(auth.calls).toEqual([
    id === google ? 'provider:google' : 'provider:apple',
  ]);
  expect(await screen.findByText('Task t-mine')).toBeOnTheScreen();
});

test('the second step follows, and a wrong code stays outside', async () => {
  const auth = new FakeAuth();
  auth.requireSecondFactor = true;
  await open({ auth });
  await press(google);
  expect(screen.getByText(/google@example\.test/)).toBeOnTheScreen();
  expect(screen.queryByTestId(google)).toBeNull();
  await fireEvent.changeText(screen.getByTestId('mfaCodeField'), '000000');
  await press('signInButton');
  expect(screen.getByText(en.connectedMfaInvalid)).toBeOnTheScreen();
  expect(screen.getByTestId('loginScreen')).toBeOnTheScreen();
  await fireEvent.changeText(screen.getByTestId('mfaCodeField'), '654321');
  await press('signInButton');
  expect(await screen.findByText('Task t-mine')).toBeOnTheScreen();
});

describe('one attempt at a time', () => {
  async function running() {
    const auth = new FakeAuth();
    auth.holdProvider = [];
    const app = await open({ auth });
    // Two taps before the screen draws again.
    await act(async () => {
      const { onClick } = screen.getByTestId(google).props;
      onClick();
      onClick();
    });
    const answer = (result: AuthResult) =>
      act(async () => auth.holdProvider?.shift()?.(result));
    return { ...app, auth, answer };
  }

  test('every other way in is locked while one runs', async () => {
    const { auth } = await running();
    await press(apple);
    await press('signInButton');
    expect(auth.calls).toEqual(['provider:google']);
    expect(screen.getByTestId(google)).toBeDisabled();
    expect(screen.getByTestId(google)).toBeBusy();
    expect(screen.getByTestId('signInButton')).toBeDisabled();
  });

  test('closing the provider’s sheet is not an error', async () => {
    const { answer } = await running();
    await answer({ status: 'cancelled' });
    expect(screen.queryByTestId('signInError')).toBeNull();
    expect(screen.queryByTestId('cancelProvider')).toBeNull();
    expect(screen.getByTestId(google)).toBeEnabled();
  });

  test('Cancel frees the screen and drops the late answer', async () => {
    const { auth, answer } = await running();
    await press('cancelProvider');
    expect(auth.providerCancels).toBe(1);
    expect(screen.getByTestId(google)).toBeEnabled();
    await answer({ status: 'failed', failure: 'offline' });
    expect(screen.queryByTestId('signInError')).toBeNull();
    await answer({ status: 'secondFactor' });
    expect(screen.queryByTestId('mfaCodeField')).toBeNull();
  });
});

test.each<[AuthFailure, string, number | undefined]>([
  ['offline', en.connectedOffline, undefined],
  ['providerUnavailable', en.connectedProviderUnavailable, undefined],
  ['providerDisabled', en.connectedProviderDisabled, undefined],
  ['providerRejected', en.authGoogleSignInFailed, undefined],
  ['providerRefused', en.connectedProviderRefused, undefined],
  ['providerBusy', en.connectedUnavailable, undefined],
  ['rateLimited', en.connectedRetrySeconds, 30],
  ['mfaRequired', en.connectedMfaUnsupported, undefined],
  ['unknown', en.connectedSignInFailed, undefined],
])('%s says what to do', async (failure, text, retryAfter) => {
  const auth = new FakeAuth();
  auth.nextResult = { status: 'failed', failure, retryAfter };
  await open({ auth });
  await press(google);
  expect(
    screen.getByText(
      text.replace('{provider}', 'Google').replace('{seconds}', '30')
    )
  ).toBeOnTheScreen();
  expect(screen.getByTestId('loginScreen')).toBeOnTheScreen();
});

test('the buttons go away when the server has switched it off', async () => {
  let enabled = true;
  const auth = new FakeAuth();
  auth.nextResult = { status: 'failed', failure: 'providerDisabled' };
  await open({ auth, enabled: () => enabled });
  enabled = false;
  await press(apple);
  await act(async () => undefined);
  expect(screen.queryByTestId(google)).toBeNull();
  expect(
    screen.getByText(
      en.connectedProviderDisabled.replace('{provider}', 'Apple')
    )
  ).toBeOnTheScreen();
});

test('is in Vietnamese on a Vietnamese phone', async () => {
  const auth = new FakeAuth();
  auth.nextResult = { status: 'failed', failure: 'providerRejected' };
  await open({ auth, locale: 'vi' });
  expect(screen.getByText(vi.authContinueWithGoogle)).toBeOnTheScreen();
  await press(apple);
  expect(screen.getByText(vi.authAppleSignInFailed)).toBeOnTheScreen();
});
