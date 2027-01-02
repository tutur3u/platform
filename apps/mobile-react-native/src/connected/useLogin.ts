import { useEffect, useRef, useState } from 'react';
import type { AuthResult, AuthService } from '../auth/auth-service';
import type { ProviderAvailability } from '../auth/provider-availability';
import type { Provider } from '../auth/provider-identity';
import type { SecurityChallenge } from '../auth/security-check';
import type { MessageKey } from '../l10n';
import { signOutProblemOf } from '../state/app-session';

export type LoginMode = 'password' | 'mfaCode';
export type LoginError = {
  key: MessageKey;
  args?: Record<string, string>;
};
type Field = 'email' | 'password' | 'code';

const emailPattern = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const sixDigits = /^\d{6}$/;

const unknownFailure = (): AuthResult => ({
  status: 'failed',
  failure: 'unknown',
});

/** The server's waits reach from seconds to a day. */
function waitMessage(seconds: number): LoginError {
  if (seconds <= 90) {
    return { key: 'connectedRetrySeconds', args: { seconds: String(seconds) } };
  }
  const minutes = Math.ceil(seconds / 60);
  if (minutes <= 90) {
    return { key: 'connectedRetryMinutes', args: { minutes: String(minutes) } };
  }
  const hours = String(Math.ceil(minutes / 60));
  return { key: 'connectedRetryHours', args: { hours } };
}

const providerNames = { google: 'Google', apple: 'Apple' } as const;
const providerFailed = {
  google: 'authGoogleSignInFailed',
  apple: 'authAppleSignInFailed',
} as const;

function failureMessage(
  result: Extract<AuthResult, { status: 'failed' }>,
  provider: Provider | null
): LoginError {
  const args = { provider: provider ? providerNames[provider] : '' };
  switch (result.failure) {
    case 'invalidCredentials':
      return { key: 'connectedSignInRefused' };
    case 'rateLimited':
      return waitMessage(result.retryAfter ?? 60);
    case 'securityCheck':
      return { key: 'connectedCheckRejected' };
    case 'mfaRequired':
      return { key: 'connectedMfaUnsupported' };
    case 'mfaInvalidCode':
      return { key: 'connectedMfaInvalid' };
    case 'sessionLost':
      return { key: 'connectedSessionEnded' };
    case 'offline':
      return { key: 'connectedOffline' };
    case 'providerUnavailable':
      return { key: 'connectedProviderUnavailable', args };
    case 'providerDisabled':
      return { key: 'connectedProviderDisabled', args };
    case 'providerRejected':
      return {
        key: provider ? providerFailed[provider] : 'connectedSignInFailed',
      };
    case 'providerRefused':
      return { key: 'connectedProviderRefused' };
    case 'providerBusy':
      return { key: 'connectedUnavailable' };
    default:
      return { key: 'connectedSignInFailed' };
  }
}

/**
 * The sign-in steps: password or a provider, then an authenticator code if
 * needed.
 */
export function useLogin(
  auth: AuthService,
  challenge: SecurityChallenge,
  availability: ProviderAvailability
) {
  const [mode, setMode] = useState<LoginMode>('password');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusyState] = useState(false);
  /** The provider whose sign-in is running. */
  const [provider, setProvider] = useState<Provider | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<LoginError | null>(null);
  const [invalid, setInvalid] = useState<Partial<Record<Field, MessageKey>>>(
    {}
  );
  /**
   * Bumped by every submit and cancel, so a late answer from an earlier
   * attempt never changes the page.
   */
  const run = useRef(0);
  const check = useRef<AbortController | null>(null);
  /** The same as `busy`, but already set for a second tap before a render. */
  const locked = useRef(false);
  const setBusy = (value: boolean) => {
    locked.current = value;
    setBusyState(value);
  };

  useEffect(
    () => () => {
      // Settles an open security check; its token is never used.
      run.current++;
      check.current?.abort();
      auth.cancelProviderLogin();
    },
    [auth]
  );

  const address = email.trim();

  const validate = (): boolean => {
    const found: typeof invalid = {};
    if (mode === 'mfaCode') {
      if (!sixDigits.test(code)) found.code = 'connectedCodeInvalid';
    } else {
      if (!emailPattern.test(address)) found.email = 'connectedEmailInvalid';
      if (!password) found.password = 'connectedPasswordRequired';
    }
    setInvalid(found);
    return Object.keys(found).length === 0;
  };

  /** A fresh token for every attempt, or why the attempt must stop. */
  const runCheck = async (): Promise<
    { token: string | null } | { stop: MessageKey }
  > => {
    const abort = new AbortController();
    check.current = abort;
    const token = await challenge.obtain(abort.signal);
    if (abort.signal.aborted) return { stop: 'connectedCheckCancelled' };
    if (challenge.required && !token) return { stop: 'connectedCheckFailed' };
    return { token };
  };

  const settle = (result: AuthResult, from: Provider | null = null) => {
    setBusy(false);
    setProvider(null);
    if (result.status === 'secondFactor') {
      // The password is not kept once the first step is done.
      setPassword('');
      setCode('');
      setMode('mfaCode');
    } else if (result.status === 'failed') {
      setError(failureMessage(result, from));
      if (
        mode === 'mfaCode' &&
        (result.failure === 'mfaRequired' || result.failure === 'sessionLost')
      ) {
        // The partial session is gone; start again.
        setCode('');
        setMode('password');
      }
    }
  };

  const submit = async () => {
    if (locked.current || !validate()) return;
    const current = ++run.current;
    setBusy(true);
    setError(null);
    let attempt: () => Promise<AuthResult>;
    if (mode === 'mfaCode') {
      attempt = () => auth.verifySecondFactor(code);
    } else {
      auth.beginSignIn();
      setChecking(true);
      const outcome = await runCheck();
      if (current !== run.current) return;
      setChecking(false);
      if ('stop' in outcome) {
        setBusy(false);
        setError({ key: outcome.stop });
        return;
      }
      attempt = () => auth.passwordLogin(address, password, outcome.token);
    }
    const result = await attempt().catch(unknownFailure);
    if (current === run.current) settle(result);
  };

  const signInWith = async (chosen: Provider) => {
    if (locked.current) return;
    const current = ++run.current;
    setBusy(true);
    setProvider(chosen);
    setError(null);
    setInvalid({});
    const result = await auth.providerLogin(chosen).catch(unknownFailure);
    if (current !== run.current) return;
    settle(result, chosen);
    // The server switched it off after the buttons appeared.
    if (result.status === 'failed' && result.failure === 'providerDisabled') {
      void availability.refresh();
    }
  };

  /** A person's own cancel is not an error. */
  const cancelProvider = () => {
    if (!provider) return;
    run.current++;
    auth.cancelProviderLogin();
    settle({ status: 'cancelled' });
  };

  const cancelSecondFactor = async () => {
    if (locked.current) return;
    const current = ++run.current;
    setBusy(true);
    setError(null);
    const problem = await signOutProblemOf(auth.cancelSecondFactor());
    if (current !== run.current) return;
    setBusy(false);
    if (problem) setError({ key: problem });
    setCode('');
    setPassword('');
    setMode('password');
  };

  return {
    mode,
    address,
    email,
    password,
    code,
    busy,
    checking,
    error,
    invalid,
    setEmail,
    setPassword,
    setCode: (value: string) => setCode(value.replace(/\D/g, '').slice(0, 6)),
    submit,
    provider,
    signInWith,
    cancelProvider,
    /** Stops the running security check. Nothing is sent. */
    cancelCheck: () => check.current?.abort(),
    cancelSecondFactor,
  };
}
