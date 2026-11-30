import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildHandoffRequest,
  classifyCrossAppHandoff,
  getConfirmedReturnKey,
  getConfirmedUserId,
  isSessionRefreshSettled,
  withHandoffTimeout,
} from './cross-app-handoff-outcome';

const tokenized =
  'https://showcase.ieeai.net/edufest/verify-token?state=s&token=t&originApp=web&targetApp=edufest';

describe('classifyCrossAppHandoff', () => {
  it('redirects only with both a tokenized returnUrl and a target app', () => {
    expect(
      classifyCrossAppHandoff(
        { returnUrl: tokenized, targetApp: 'edufest' },
        { stepUpAttempted: false }
      )
    ).toEqual({ kind: 'redirect', returnUrl: tokenized });
    expect(
      classifyCrossAppHandoff(
        { returnUrl: tokenized },
        { stepUpAttempted: false }
      )
    ).toEqual({ failure: 'handoff', kind: 'failure' });
  });

  it('opens MFA step-up once for a required-MFA refusal', () => {
    expect(
      classifyCrossAppHandoff(
        { code: 'MFA_REQUIRED' },
        { stepUpAttempted: false }
      )
    ).toEqual({ kind: 'mfa_step_up' });
    expect(
      classifyCrossAppHandoff(
        { code: 'MFA_REQUIRED' },
        { stepUpAttempted: true }
      )
    ).toEqual({ failure: 'handoff', kind: 'failure' });
  });

  it.each([
    [{ code: 'AUTH_UNAVAILABLE' }, 'handoff'],
    [{ code: 'ACCOUNT_CHANGED' }, 'handoff'],
    [{ error: 'Failed to generate token' }, 'handoff'],
    [
      { code: 'PKCE_REQUIRED', error: 'An S256 code challenge is required' },
      'handoff',
    ],
    [null, 'handoff'],
    [{ error: 'Invalid returnUrl' }, 'invalid'],
  ] as const)('maps %j to a %s failure', (handoff, failure) => {
    expect(
      classifyCrossAppHandoff(handoff, { stepUpAttempted: false })
    ).toEqual({ failure, kind: 'failure' });
  });
});

describe('getConfirmedReturnKey', () => {
  it('binds a confirmation to both the account and the exact returnUrl', () => {
    const key = getConfirmedReturnKey('user-1', 'https://a.example/cb');

    expect(key).not.toBeNull();
    expect(getConfirmedReturnKey('user-2', 'https://a.example/cb')).not.toBe(
      key
    );
    expect(
      getConfirmedReturnKey('user-1', 'https://a.example/cb?x=1')
    ).not.toBe(key);
    expect(getConfirmedReturnKey(undefined, 'https://a.example/cb')).toBeNull();
    expect(getConfirmedReturnKey('user-1', null)).toBeNull();
  });
});

describe('withHandoffTimeout', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('rejects a handoff step that never settles', async () => {
    vi.useFakeTimers();
    const stalled = withHandoffTimeout(new Promise<never>(() => {}), 1000);
    const assertion = expect(stalled).rejects.toThrow('timed out');

    await vi.advanceTimersByTimeAsync(1000);
    await assertion;
  });

  it('passes through a step that settles in time', async () => {
    await expect(withHandoffTimeout(Promise.resolve('ok'), 1000)).resolves.toBe(
      'ok'
    );
  });
});

describe('getConfirmedUserId', () => {
  it('applies a confirmation only to the return it confirmed', () => {
    const key = getConfirmedReturnKey('user-1', 'https://a.example/cb');

    expect(getConfirmedUserId(key, 'https://a.example/cb')).toBe('user-1');
    expect(getConfirmedUserId(key, 'https://mail.example/cb')).toBeUndefined();
    expect(getConfirmedUserId(null, 'https://a.example/cb')).toBeUndefined();
    expect(getConfirmedUserId('not json', 'x')).toBeUndefined();
  });
});

describe('isSessionRefreshSettled', () => {
  it('accepts a refresh, or a browser that has no session to refresh', () => {
    expect(isSessionRefreshSettled({ error: null })).toBe(true);
    expect(isSessionRefreshSettled(undefined)).toBe(true);
    expect(
      isSessionRefreshSettled({ error: { name: 'AuthSessionMissingError' } })
    ).toBe(true);
    expect(isSessionRefreshSettled({ error: { name: 'AuthApiError' } })).toBe(
      false
    );
  });
});

describe('buildHandoffRequest', () => {
  const returnUrl =
    'https://mastermind.tuturuuu.com/verify-token?nextUrl=%2Fen';
  const request = (query: string) =>
    buildHandoffRequest(new URLSearchParams(query), returnUrl, null);

  it('forwards the live-class consent only for a confirmed account', () => {
    expect(request('liveClass=1')).not.toHaveProperty('liveClassConsent');
    const confirmed = buildHandoffRequest(
      new URLSearchParams('liveClass=1'),
      returnUrl,
      getConfirmedReturnKey('user-1', returnUrl),
      true
    );
    expect(confirmed).toMatchObject({
      expectedUserId: 'user-1',
      liveClassConsent: true,
    });
    expect(
      buildHandoffRequest(
        new URLSearchParams('liveClass=yes'),
        returnUrl,
        getConfirmedReturnKey('user-1', returnUrl),
        true
      )
    ).not.toHaveProperty('liveClassConsent');
    // Only an account-link confirmation shows the Meet request.
    expect(
      buildHandoffRequest(
        new URLSearchParams('liveClass=1'),
        returnUrl,
        getConfirmedReturnKey('user-1', returnUrl)
      )
    ).not.toHaveProperty('liveClassConsent');
  });

  it('forwards the second-factor age the returning app asked for', () => {
    expect(request('mfaMaxAge=30')).toMatchObject({ mfaMaxAge: 30, returnUrl });
    // The mint judges the range; the form only passes a number on.
    expect(request('mfaMaxAge=999999').mfaMaxAge).toBe(999_999);
  });

  it('asks for nothing when the value is absent or not a whole number', () => {
    for (const query of [
      '',
      'mfaMaxAge=',
      'mfaMaxAge=-30',
      'mfaMaxAge=30.5',
      'mfaMaxAge=1e3',
      'mfaMaxAge=30s',
      'mfaMaxAge=%2030',
      'mfaMaxAge=1234567',
    ])
      expect('mfaMaxAge' in request(query)).toBe(false);
  });

  it('never lets the value reach the return URL', () => {
    expect(request('mfaMaxAge=30').returnUrl).toBe(returnUrl);
  });
});
