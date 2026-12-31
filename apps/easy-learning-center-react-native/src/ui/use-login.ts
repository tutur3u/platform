import { useEffect, useRef, useState } from 'react';
import type { AuthResult, AuthService } from '../auth/auth-service';
import type { SecurityChallenge } from '../auth/security-check';
import type { StringKey } from '../l10n/strings';
import { signOutProblemOf } from '../state/app-session';

export type LoginMode = 'password' | 'otpEmail' | 'otpCode' | 'mfaCode';
export type LoginError = {
  key: StringKey;
  args?: Record<string, string>;
  /** The server answered and refused the email or password. */
  refused?: boolean;
};
type Field = 'email' | 'password' | 'code';

const emailPattern = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const sixDigits = /^\d{6}$/;

/** The server's waits reach from seconds to a day. */
function waitMessage(seconds: number): LoginError {
  if (seconds <= 90) {
    return { key: 'retryAfter', args: { seconds: String(seconds) } };
  }
  const minutes = Math.ceil(seconds / 60);
  if (minutes <= 90) {
    return { key: 'retryAfterMinutes', args: { minutes: String(minutes) } };
  }
  const hours = String(Math.ceil(minutes / 60));
  return { key: 'retryAfterHours', args: { hours } };
}

function failureMessage(
  result: Extract<AuthResult, { status: 'failed' }>
): LoginError {
  switch (result.failure) {
    case 'invalidCredentials':
      return { key: 'signInFailed', refused: true };
    case 'rateLimited':
      return waitMessage(result.retryAfter ?? 60);
    case 'securityCheck':
      return { key: 'securityCheckRejected' };
    case 'mfaRequired':
      return { key: 'mfaRequired' };
    case 'mfaInvalidCode':
      return { key: 'mfaInvalid' };
    case 'sessionLost':
      return { key: 'sessionExpired' };
    case 'offline':
      return { key: 'offline' };
    default:
      return { key: 'signInFailed' };
  }
}

/** The sign-in steps: password or email code, then any second factor. */
export function useLogin(auth: AuthService, challenge: SecurityChallenge) {
  const [mode, setMode] = useState<LoginMode>('password');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<LoginError | null>(null);
  const [invalid, setInvalid] = useState<Partial<Record<Field, StringKey>>>({});
  const [codesOn, setCodesOn] = useState(false);
  /**
   * Bumped by every submit, step change and cancel, so a late answer from an
   * earlier attempt never changes the page.
   */
  const run = useRef(0);
  const check = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      // Settles an open security check; its token is never used.
      run.current++;
      check.current?.abort();
    },
    []
  );

  useEffect(() => {
    let open = true;
    void auth.codeSignInAvailable().then(
      (available) => open && setCodesOn(available),
      () => undefined
    );
    return () => {
      open = false;
    };
  }, [auth]);

  const address = email.trim();
  const needsCode = mode === 'otpCode' || mode === 'mfaCode';

  const validate = (): boolean => {
    const found: typeof invalid = {};
    if (needsCode) {
      if (!sixDigits.test(code)) found.code = 'codeInvalid';
    } else {
      if (!emailPattern.test(address)) found.email = 'emailInvalid';
      if (mode === 'password' && !password) found.password = 'passwordRequired';
    }
    setInvalid(found);
    return Object.keys(found).length === 0;
  };

  /** A fresh token for every attempt, or why the attempt must stop. */
  const runCheck = async (): Promise<
    { token: string | null } | { stop: StringKey }
  > => {
    const abort = new AbortController();
    check.current = abort;
    const token = await challenge.obtain(abort.signal);
    if (abort.signal.aborted) return { stop: 'securityCheckCancelled' };
    if (challenge.required && !token) return { stop: 'securityCheckFailed' };
    return { token };
  };

  const send = (token: string | null): Promise<AuthResult> => {
    switch (mode) {
      case 'password':
        return auth.passwordLogin(address, password, token);
      case 'otpEmail':
        return auth.sendOtp(address, token);
      case 'otpCode':
        return auth.verifyOtp(address, code);
      case 'mfaCode':
        return auth.verifySecondFactor(code);
    }
  };

  const settle = (result: AuthResult) => {
    setBusy(false);
    if (result.status === 'secondFactor') {
      // The password is not kept once the first step is done.
      setPassword('');
      setCode('');
      setMode('mfaCode');
    } else if (result.status === 'failed') {
      setError(failureMessage(result));
      if (
        mode === 'mfaCode' &&
        (result.failure === 'mfaRequired' || result.failure === 'sessionLost')
      ) {
        // The partial session is gone; start again.
        setCode('');
        setMode('password');
      }
    } else if (result.status === 'ok' && mode === 'otpEmail') {
      setMode('otpCode');
    }
  };

  const submit = async () => {
    if (busy || !validate()) return;
    const current = ++run.current;
    setBusy(true);
    setError(null);
    let token: string | null = null;
    if (!needsCode) {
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
      token = outcome.token;
    }
    const result = await send(token).catch((): AuthResult => ({
      status: 'failed',
      failure: 'unknown',
    }));
    if (current === run.current) settle(result);
  };

  const cancelSecondFactor = async () => {
    if (busy) return;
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

  const switchMode = (next: LoginMode) => {
    run.current++;
    setMode(next);
    setError(null);
    setInvalid({});
    setCode('');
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
    /** Stops the running security check. Nothing is sent. */
    cancelCheck: () => check.current?.abort(),
    cancelSecondFactor,
    /** Email codes are only offered while the platform sends them. */
    canSwitchMode: mode !== 'password' || codesOn,
    switchMode,
  };
}
