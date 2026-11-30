// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createExternalSessionTransfer,
  readExternalSessionTransfer,
} from './external-session-transfer';

const USER_ID = '00000000-0000-4000-8000-00000000000a';
const SESSION_ID = '00000000-0000-4000-8000-00000000000b';
const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

function transferScopes(profile: boolean, liveClass?: boolean) {
  const { externalSessionTransfer } = createExternalSessionTransfer(
    USER_ID,
    'upskii',
    SESSION_ID,
    CHALLENGE,
    profile,
    liveClass
  );
  return readExternalSessionTransfer(
    externalSessionTransfer,
    USER_ID,
    'upskii',
    CHALLENGE
  )?.scopes;
}

describe('external session transfer consents', () => {
  beforeEach(() => {
    vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', 'test-secret');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('carries the live-class consent only when the confirmation approved it', () => {
    expect(transferScopes(false, true)).toContain(
      'meet:rooms:external-class:write'
    );
    expect(transferScopes(false)).not.toContain(
      'meet:rooms:external-class:write'
    );
    expect(transferScopes(true, false)).toEqual(
      expect.arrayContaining(['profile', 'email'])
    );
  });

  it('binds the consent to its user, app and PKCE challenge', () => {
    const { externalSessionTransfer } = createExternalSessionTransfer(
      USER_ID,
      'upskii',
      SESSION_ID,
      CHALLENGE,
      false,
      true
    );
    expect(
      readExternalSessionTransfer(
        externalSessionTransfer,
        USER_ID,
        'upskii',
        'another-challenge'
      )
    ).toBeUndefined();
    expect(
      readExternalSessionTransfer(
        externalSessionTransfer,
        USER_ID,
        'other-app',
        CHALLENGE
      )
    ).toBeUndefined();
  });
});
