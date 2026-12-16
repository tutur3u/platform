import { signLiveSession } from '@tuturuuu/meet-core/features/live-assistant/token';
import { describe, expect, it, vi } from 'vitest';
import {
  handleParleyLiveConnect,
  type ParleyLiveConnectEnv,
  type ParleyLiveConnectMounts,
} from './live-connect';

const SECRET = 'parley-live-connect-test-secret-0123456789';
const SESSION_ID = '00000000-0000-4000-8000-000000000042';
const MOUNTS: ParleyLiveConnectMounts = {
  rootHosts: ['parley.tuturuuu.com'],
  mountHosts: ['tuturuuu.com'],
  basePath: '/parley',
};

function createClaims(app: 'meet' | 'parley' = 'parley', expiresInMs = 60_000) {
  return {
    audience: 'meet-live' as const,
    app,
    sessionId: SESSION_ID,
    meetingId: '00000000-0000-4000-8000-000000000001',
    billingWorkspaceId: '00000000-0000-4000-8000-000000000002',
    ownerId: '00000000-0000-4000-8000-000000000003',
    mode: 'personal' as const,
    inputSource: 'private-microphone' as const,
    consentVersion: '2026-12-01',
    consentRevision: 1,
    expiresAt: Date.now() + expiresInMs,
  };
}

function createEnv() {
  const fetch = vi.fn(
    async (_input: string, _init?: RequestInit) =>
      new Response('upgraded', { status: 200 })
  );
  const idFromName = vi.fn((name: string) => name);
  const get = vi.fn(() => ({ fetch }));
  const env: ParleyLiveConnectEnv = {
    MEET_REALTIME_TOKEN_SECRET: SECRET,
    MEET_LIVE: { idFromName, get },
  };
  return { env, fetch, idFromName, get };
}

describe('handleParleyLiveConnect', () => {
  it('refuses a cross-origin request with 403', async () => {
    const { env, get } = createEnv();
    const token = signLiveSession(createClaims('parley'), SECRET);
    const request = new Request('https://parley.tuturuuu.com/live-connect', {
      headers: {
        Origin: 'https://evil.example',
        Upgrade: 'websocket',
        'Sec-WebSocket-Protocol': `meet-live, auth.${token}`,
      },
    });
    const response = await handleParleyLiveConnect(request, env, MOUNTS);
    expect(response?.status).toBe(403);
    expect(get).not.toHaveBeenCalled();

    const mismatchedApex = new Request(
      'https://tuturuuu.com/parley/live-connect',
      {
        headers: {
          Origin: 'https://parley.tuturuuu.com',
          Upgrade: 'websocket',
          'Sec-WebSocket-Protocol': `meet-live, auth.${token}`,
        },
      }
    );
    const apexResponse = await handleParleyLiveConnect(
      mismatchedApex,
      env,
      MOUNTS
    );
    expect(apexResponse?.status).toBe(403);
    expect(get).not.toHaveBeenCalled();
  });

  it('refuses a non-WebSocket or non-GET request to /live-connect with 403', async () => {
    const { env, get } = createEnv();
    const token = signLiveSession(createClaims('parley'), SECRET);
    const plainHttp = new Request('https://parley.tuturuuu.com/live-connect', {
      headers: {
        Origin: 'https://parley.tuturuuu.com',
        'Sec-WebSocket-Protocol': `meet-live, auth.${token}`,
      },
    });
    expect(
      (await handleParleyLiveConnect(plainHttp, env, MOUNTS))?.status
    ).toBe(403);

    const postUpgrade = new Request(
      'https://parley.tuturuuu.com/live-connect',
      {
        method: 'POST',
        headers: {
          Origin: 'https://parley.tuturuuu.com',
          Upgrade: 'websocket',
          'Sec-WebSocket-Protocol': `meet-live, auth.${token}`,
        },
      }
    );
    expect(
      (await handleParleyLiveConnect(postUpgrade, env, MOUNTS))?.status
    ).toBe(403);
    expect(get).not.toHaveBeenCalled();
  });

  it('refuses a request missing the meet-live subprotocol with 400', async () => {
    const { env, get } = createEnv();
    const token = signLiveSession(createClaims('parley'), SECRET);
    const request = new Request('https://parley.tuturuuu.com/live-connect', {
      headers: {
        Origin: 'https://parley.tuturuuu.com',
        Upgrade: 'websocket',
        'Sec-WebSocket-Protocol': `auth.${token}`,
      },
    });
    expect((await handleParleyLiveConnect(request, env, MOUNTS))?.status).toBe(
      400
    );
    expect(get).not.toHaveBeenCalled();
  });

  it('refuses a missing or invalid auth. token with 401', async () => {
    const { env, get } = createEnv();
    const missingToken = new Request(
      'https://parley.tuturuuu.com/live-connect',
      {
        headers: {
          Origin: 'https://parley.tuturuuu.com',
          Upgrade: 'websocket',
          'Sec-WebSocket-Protocol': 'meet-live',
        },
      }
    );
    expect(
      (await handleParleyLiveConnect(missingToken, env, MOUNTS))?.status
    ).toBe(401);

    const badToken = new Request('https://parley.tuturuuu.com/live-connect', {
      headers: {
        Origin: 'https://parley.tuturuuu.com',
        Upgrade: 'websocket',
        'Sec-WebSocket-Protocol': 'meet-live, auth.not-a-valid-token',
      },
    });
    expect((await handleParleyLiveConnect(badToken, env, MOUNTS))?.status).toBe(
      401
    );

    const expiredToken = signLiveSession(
      createClaims('parley', -10_000),
      SECRET
    );
    const expired = new Request('https://parley.tuturuuu.com/live-connect', {
      headers: {
        Origin: 'https://parley.tuturuuu.com',
        Upgrade: 'websocket',
        'Sec-WebSocket-Protocol': `meet-live, auth.${expiredToken}`,
      },
    });
    expect((await handleParleyLiveConnect(expired, env, MOUNTS))?.status).toBe(
      401
    );
    expect(get).not.toHaveBeenCalled();
  });

  it('refuses a token whose claims.app names another app with 401', async () => {
    const { env, get } = createEnv();
    const meetToken = signLiveSession(createClaims('meet'), SECRET);
    const request = new Request('https://tuturuuu.com/parley/live-connect', {
      headers: {
        Origin: 'https://tuturuuu.com',
        Upgrade: 'websocket',
        'Sec-WebSocket-Protocol': `meet-live, auth.${meetToken}`,
      },
    });
    expect((await handleParleyLiveConnect(request, env, MOUNTS))?.status).toBe(
      401
    );
    expect(get).not.toHaveBeenCalled();
  });

  it('refuses when MEET_REALTIME_TOKEN_SECRET is missing (401) or MEET_LIVE binding is missing (503)', async () => {
    const token = signLiveSession(createClaims('parley'), SECRET);
    const request = new Request('https://parley.tuturuuu.com/live-connect', {
      headers: {
        Origin: 'https://parley.tuturuuu.com',
        Upgrade: 'websocket',
        'Sec-WebSocket-Protocol': `meet-live, auth.${token}`,
      },
    });
    const noSecret = await handleParleyLiveConnect(
      request,
      { MEET_REALTIME_TOKEN_SECRET: '' },
      MOUNTS
    );
    expect(noSecret?.status).toBe(401);

    const noBinding = await handleParleyLiveConnect(
      request,
      { MEET_REALTIME_TOKEN_SECRET: SECRET },
      MOUNTS
    );
    expect(noBinding?.status).toBe(503);
  });

  it('ignores unadmitted hosts, prefix confusion, and non-live-connect paths', () => {
    const { env, get } = createEnv();
    const token = signLiveSession(createClaims('parley'), SECRET);
    const makeUpgrade = (url: string) =>
      new Request(url, {
        headers: {
          Origin: new URL(url).origin,
          Upgrade: 'websocket',
          'Sec-WebSocket-Protocol': `meet-live, auth.${token}`,
        },
      });
    expect(
      handleParleyLiveConnect(
        makeUpgrade('https://unknown.invalid/live-connect'),
        env,
        MOUNTS
      )
    ).toBeNull();
    expect(
      handleParleyLiveConnect(
        makeUpgrade('https://tuturuuu.com/parley-x/live-connect'),
        env,
        MOUNTS
      )
    ).toBeNull();
    expect(
      handleParleyLiveConnect(
        makeUpgrade('https://parley.tuturuuu.com/parley/live-connect'),
        env,
        MOUNTS
      )
    ).toBeNull();
    expect(
      handleParleyLiveConnect(
        new Request('https://tuturuuu.com/parley/api/build-info'),
        env,
        MOUNTS
      )
    ).toBeNull();
    expect(get).not.toHaveBeenCalled();
  });

  it.each([
    'https://parley.tuturuuu.com/live-connect',
    'https://tuturuuu.com/parley/live-connect',
  ])(
    'forwards a valid Parley WebSocket upgrade at %s to MEET_LIVE without cookies',
    async (url) => {
      const { env, fetch, idFromName, get } = createEnv();
      const token = signLiveSession(createClaims('parley'), SECRET);
      const parsed = new URL(url);
      const request = new Request(url, {
        headers: {
          Origin: parsed.origin,
          Upgrade: 'WebSocket',
          'Sec-WebSocket-Protocol': `meet-live, auth.${token}`,
          Cookie: 'sb-shared-auth-token=secret-session',
          Authorization: 'Bearer secret-token',
        },
      });
      const response = await handleParleyLiveConnect(request, env, MOUNTS);
      expect(response?.status).toBe(200);
      expect(idFromName).toHaveBeenCalledWith(SESSION_ID);
      expect(get).toHaveBeenCalledWith(SESSION_ID);
      expect(fetch).toHaveBeenCalledOnce();
      const init = fetch.mock.calls[0]?.[1] as
        | { headers?: Record<string, string> }
        | undefined;
      expect(init?.headers).toBeDefined();
      expect(init?.headers?.cookie).toBeUndefined();
      expect(init?.headers?.authorization).toBeUndefined();
      expect(init?.headers?.origin).toBe(parsed.origin);
    }
  );
});
