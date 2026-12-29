import { useEffect, useRef, useState } from 'react';
import type { AuthResult, AuthService } from '../auth/auth-service';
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

function failureMessage(
  result: Extract<AuthResult, { status: 'failed' }>
): LoginError {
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
    default:
      return { key: 'connectedSignInFailed' };
  }
}

/** The sign-in steps: password, then an authenticator code if needed. */
export function useLogin(auth: AuthService, challenge: SecurityChallenge) {
  const [mode, setMode] = useState<LoginMode>('password');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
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

  useEffect(
    () => () => {
      // Settles an open security check; its token is never used.
      run.current++;
      check.current?.abort();
    },
    []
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
    }
  };

  const submit = async () => {
    if (busy || !validate()) return;
    const current = ++run.current;
    setBusy(true);
    setError(null);
    let attempt: () => Promise<AuthResult>;
    if (mode === 'mfaCode') {
      attempt = () => auth.verifySecondFactor(code);
    } else {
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
    const result = await attempt().catch((): AuthResult => ({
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
  };
}
