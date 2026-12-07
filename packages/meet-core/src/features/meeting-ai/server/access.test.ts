vi.mock('@tuturuuu/meet-core/parley/repository', () => ({
  isParleySession: async () => false,
}));

import { MeetAiGenerationError } from '@tuturuuu/ai/meetings/failure';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  cloudflare: vi.fn(),
  user: vi.fn(),
  membership: vi.fn(),
  admin: vi.fn(),
  shared: vi.fn(),
  scenarioMode: vi.fn(),
  parleyAccess: vi.fn(),
  resolve: vi.fn(
    async ({
      wsId,
    }: {
      wsId: string;
      principal: { id: string; email: string | null };
    }) => (wsId === 'personal' ? 'workspace' : wsId)
  ),
}));
vi.mock('../../../scenario/session', () => ({
  getScenarioSessionMode: mocks.scenarioMode,
}));
vi.mock('../../../parley-access', () => ({
  hasParleyAccess: mocks.parleyAccess,
}));
vi.mock('server-only', () => ({}));
vi.mock('@opennextjs/cloudflare', () => ({
  getCloudflareContext: mocks.cloudflare,
}));
const bindOperators = (value?: string) =>
  mocks.cloudflare.mockResolvedValue({
    env: {
      MEET_AI_PROTECTED_WORKSPACE_IDS: '00000000-0000-4000-8000-0000000000ee',
      MEET_AI_DISABLED: value ? 'false' : 'true',
    },
  });
vi.mock('./room-access', () => ({ canReadSharedMeetingNotes: mocks.shared }));
vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: mocks.user,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.admin,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  resolveWorkspaceIdForPrincipal: mocks.resolve,
  verifyWorkspaceMembershipType: mocks.membership,
}));

import { MeetAiError, meetAiAccess, meetAiResponse } from './access';

const params = {
  params: Promise.resolve({
    wsId: 'workspace',
    meetingId: '00000000-0000-4000-8000-000000000001',
  }),
};
const request = (origin = 'https://meet.tuturuuu.com') =>
  new Request(
    'https://meet.tuturuuu.com/api/meet-ai/workspace/00000000-0000-4000-8000-000000000001',
    { method: 'POST', headers: { origin } }
  );
describe('Meet AI satellite authorization', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    bindOperators('workspace');
    mocks.scenarioMode.mockResolvedValue(null);
    mocks.parleyAccess.mockResolvedValue(false);
    mocks.resolve.mockImplementation(async ({ wsId }) =>
      wsId === 'personal' ? 'workspace' : wsId
    );
  });
  it('returns a configuration status separately from upstream failures', async () => {
    const response = await meetAiResponse(async () => {
      throw new MeetAiGenerationError('missing_configuration');
    });
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      code: 'MEET_AI_NOT_CONFIGURED',
      error: 'Meeting AI is not configured',
    });
  });
  it('returns a safe upstream status for provider failures', async () => {
    const response = await meetAiResponse(async () => {
      throw new MeetAiGenerationError();
    });
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({
      code: 'MEET_AI_PROVIDER_UNAVAILABLE',
      error: 'Meeting AI provider request failed',
    });
  });
  it('rejects cross-origin spending before resolving identity', async () => {
    const response = await meetAiResponse(() =>
      meetAiAccess(request('https://evil.example'), params, true)
    );
    expect(response.status).toBe(403);
    expect(mocks.user).not.toHaveBeenCalled();
  });
  describe('workspace-wide mutation denial', () => {
    const allowed = '00000000-0000-4000-8000-0000000000aa';
    const denied = '00000000-0000-4000-8000-0000000000bb';
    const forWorkspace = (wsId: string) => ({
      params: Promise.resolve({
        wsId,
        meetingId: '00000000-0000-4000-8000-000000000001',
      }),
    });
    const signedInHost = (storedWsId?: string) => {
      const query = {
        select: vi.fn(),
        eq: vi.fn(),
        maybeSingle: vi.fn().mockResolvedValue({
          data: { id: 'meeting', creator_id: 'actor' },
          error: null,
        }),
      };
      query.select.mockReturnValue(query);
      query.eq.mockImplementation((key: string, value: string) => {
        if (key === 'ws_id')
          query.maybeSingle.mockResolvedValue({
            data: {
              id: 'meeting',
              creator_id: 'actor',
              ws_id: storedWsId ?? value,
            },
            error: null,
          });
        return query;
      });
      mocks.admin.mockResolvedValue({ from: () => query });
      mocks.user.mockResolvedValue({ id: 'actor' });
      mocks.membership.mockResolvedValue({ ok: true });
    };
    it('gates mutations on the stored meeting workspace, never the request identity', async () => {
      bindOperators(allowed);
      signedInHost('00000000-0000-4000-8000-0000000000ee');
      const response = await meetAiResponse(() =>
        meetAiAccess(request(), forWorkspace(allowed), true)
      );
      expect(response.status).toBe(403);
    });
    it('returns the canonical stored identity after a noncanonical lookup', async () => {
      bindOperators(allowed);
      signedInHost(allowed);
      const access = await meetAiAccess(
        request(),
        forWorkspace(allowed.replaceAll('-', ''))
      );
      expect(access.wsId).toBe(allowed);
      await expect(
        meetAiAccess(request(), forWorkspace(allowed), true)
      ).rejects.toMatchObject({ status: 403 });
    });
    for (const stored of ['00000000-0000-4000-8000-0000000000ee', denied]) {
      it.each([
        stored.replaceAll('-', ''),
        `{${stored}}`,
        stored.toUpperCase(),
        ` ${stored}`,
        `${stored}\n`,
        `urn:uuid:${stored}`,
      ])(
        'denies noncanonical request %j using the protected or denylisted stored workspace',
        async (raw) => {
          mocks.cloudflare.mockResolvedValue({
            env: {
              MEET_AI_PROTECTED_WORKSPACE_IDS:
                '00000000-0000-4000-8000-0000000000ee',
              MEET_AI_DISABLED_WORKSPACE_IDS: denied,
              MEET_AI_DISABLED: 'false',
            },
          });
          signedInHost(stored);
          const response = await meetAiResponse(() =>
            meetAiAccess(request(), forWorkspace(raw), true)
          );
          expect(response.status).toBe(403);
          expect(await response.json()).toMatchObject({
            code: 'MEET_AI_WORKSPACE_NOT_ENABLED',
          });
        }
      );
    }
    it('denies every workspace when the kill switch is set', async () => {
      bindOperators('');
      signedInHost();
      const response = await meetAiResponse(() =>
        meetAiAccess(request(), forWorkspace(allowed), true)
      );
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({
        code: 'MEET_AI_WORKSPACE_NOT_ENABLED',
        error: 'Meet AI is temporarily unavailable',
      });
    });
    it('denies mutations without acceptance while retaining canonical reads', async () => {
      bindOperators(allowed);
      signedInHost();
      expect(
        (
          await meetAiResponse(() =>
            meetAiAccess(request(), forWorkspace(denied), true)
          )
        ).status
      ).toBe(403);
      const access = await meetAiAccess(request(), forWorkspace(allowed));
      expect(access.wsId).toBe(allowed);
      await expect(
        meetAiAccess(request(), forWorkspace(allowed), true)
      ).rejects.toMatchObject({ status: 403 });
    });
    it('denies with the injected kill switch even if ambient process.env enables deployment', async () => {
      vi.stubEnv('MEET_AI_DISABLED', 'false');
      bindOperators(undefined);
      signedInHost();
      const response = await meetAiResponse(() =>
        meetAiAccess(request(), forWorkspace(allowed), true)
      );
      expect(response.status).toBe(403);
      vi.unstubAllEnvs();
    });
    it('retains resolved personal identities but denies writes for personal and handle lookups', async () => {
      bindOperators(allowed);
      signedInHost();
      mocks.resolve.mockImplementation(async ({ wsId }) =>
        wsId === 'personal' ? allowed : denied
      );
      expect(
        (await meetAiAccess(request(), forWorkspace('personal'))).wsId
      ).toBe(allowed);
      await expect(
        meetAiAccess(request(), forWorkspace('personal'), true)
      ).rejects.toMatchObject({ status: 403 });
      // A raw value that looks like a workspace ID does not establish acceptance for a different workspace.
      expect(
        (
          await meetAiResponse(() =>
            meetAiAccess(request(), forWorkspace(allowed), true)
          )
        ).status
      ).toBe(403);
      expect(
        (
          await meetAiResponse(() =>
            meetAiAccess(request(), forWorkspace('team-handle'), true)
          )
        ).status
      ).toBe(403);
    });
    it('keeps reads of existing notes available for workspaces without acceptance', async () => {
      bindOperators(allowed);
      signedInHost();
      expect((await meetAiAccess(request(), forWorkspace(denied))).wsId).toBe(
        denied
      );
    });
  });
  it('requires a signed-in satellite actor', async () => {
    mocks.user.mockResolvedValue(null);
    expect(
      (await meetAiResponse(() => meetAiAccess(request(), params))).status
    ).toBe(401);
    expect(mocks.admin).not.toHaveBeenCalled();
  });
  it.each([['membership_lookup_failed', 500]])(
    'handles %s without querying meeting data',
    async (error, status) => {
      const from = vi.fn();
      mocks.admin.mockResolvedValue({ from });
      mocks.user.mockResolvedValue({ id: 'actor' });
      mocks.membership.mockResolvedValue({ ok: false, error });
      expect(
        (await meetAiResponse(() => meetAiAccess(request(), params))).status
      ).toBe(status);
      expect(from).not.toHaveBeenCalled();
    }
  );
  it('allows shared participant reads but reserves mutations for the creator', async () => {
    const query = {
      select: vi.fn(),
      eq: vi.fn(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: { id: 'meeting', creator_id: 'other', ws_id: 'workspace' },
        error: null,
      }),
    };
    query.select.mockReturnValue(query);
    query.eq.mockReturnValue(query);
    mocks.admin.mockResolvedValue({ from: () => query });
    mocks.user.mockResolvedValue({ id: 'actor' });
    mocks.membership.mockResolvedValue({ ok: true });
    mocks.shared.mockResolvedValue(false);
    expect(
      (await meetAiResponse(() => meetAiAccess(request(), params))).status
    ).toBe(403);
    mocks.shared.mockResolvedValue(true);
    const personal = await meetAiAccess(request(), {
      params: Promise.resolve({
        wsId: 'personal',
        meetingId: '00000000-0000-4000-8000-000000000001',
      }),
    });
    expect(personal.wsId).toBe('workspace');
    expect(mocks.resolve).toHaveBeenCalledWith(
      expect.objectContaining({
        wsId: 'personal',
        principal: { id: 'actor', email: null },
      })
    );
    expect((await meetAiAccess(request(), params)).canManage).toBe(false);
    mocks.membership.mockResolvedValue({
      ok: false,
      error: 'membership_missing',
    });
    expect((await meetAiAccess(request(), params)).canManage).toBe(false);
    mocks.shared.mockRejectedValue(new Error('offline'));
    expect(
      (await meetAiResponse(() => meetAiAccess(request(), params))).status
    ).toBe(503);
    expect(
      (await meetAiResponse(() => meetAiAccess(request(), params, true))).status
    ).toBe(403);
    expect(query.eq).toHaveBeenCalledWith('ws_id', 'workspace');
  });

  describe('INV-12: dedicated scenario rooms restrict Meet AI notes to the facilitator', () => {
    const setupMeeting = (creatorId: string) => {
      const query = {
        select: vi.fn(),
        eq: vi.fn(),
        maybeSingle: vi.fn().mockResolvedValue({
          data: {
            id: '00000000-0000-4000-8000-000000000001',
            creator_id: creatorId,
            ws_id: 'workspace',
          },
          error: null,
        }),
      };
      query.select.mockReturnValue(query);
      query.eq.mockReturnValue(query);
      mocks.admin.mockResolvedValue({ from: () => query });
      mocks.user.mockResolvedValue({
        id: 'actor',
        email: 'admin@tuturuuu.com',
      });
      mocks.membership.mockResolvedValue({ ok: true });
    };

    it('admits the facilitator with Parley access on dedicated scenario rooms', async () => {
      setupMeeting('actor');
      mocks.scenarioMode.mockResolvedValue('dedicated');
      mocks.parleyAccess.mockResolvedValue(true);

      const access = await meetAiAccess(request(), params);
      expect(access.canManage).toBe(true);
      expect(mocks.shared).not.toHaveBeenCalled();
    });

    it('refuses non-host attendees and notes admins with 403 before shared notes check (F7)', async () => {
      setupMeeting('other-host');
      mocks.scenarioMode.mockResolvedValue('dedicated');
      mocks.parleyAccess.mockResolvedValue(true);
      mocks.shared.mockResolvedValue(true);

      const response = await meetAiResponse(() =>
        meetAiAccess(request(), params)
      );
      expect(response.status).toBe(403);
      expect(mocks.shared).not.toHaveBeenCalled();
    });

    it('fails closed with 503 when scenario mode or hasParleyAccess errors', async () => {
      setupMeeting('actor');
      mocks.scenarioMode.mockRejectedValueOnce(new Error('db offline'));
      expect(
        (await meetAiResponse(() => meetAiAccess(request(), params))).status
      ).toBe(503);

      mocks.scenarioMode.mockResolvedValueOnce('dedicated');
      mocks.parleyAccess.mockRejectedValueOnce(new Error('auth offline'));
      expect(
        (await meetAiResponse(() => meetAiAccess(request(), params))).status
      ).toBe(503);
    });
  });
});

it('returns an allowlisted provider failure code without raw provider details', async () => {
  const response = await meetAiResponse(async () => {
    throw new MeetAiGenerationError('quota_exceeded', 429);
  });
  expect(response.status).toBe(502);
  expect(await response.json()).toMatchObject({
    code: 'MEET_AI_PROVIDER_LIMIT',
    error: 'Meeting AI provider request failed',
  });
});

describe('Meet AI error logging', () => {
  it('logs only safe exception details and at most three source locations', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const error = new TypeError('fetch failed');
      error.stack = [
        'TypeError: fetch failed',
        '    at start (worker.js:12:34)',
        '    at helper (worker.js:54:76)',
        '    at fetch (worker.js:78:90)',
        '    at outer (worker.js:91:92)',
      ].join('\n');
      const response = await meetAiResponse(() => Promise.reject(error));

      expect(response.status).toBe(500);
      expect(await response.json()).toMatchObject({
        error: 'Meeting AI request failed',
      });
      expect(log).toHaveBeenCalledExactlyOnceWith('Meeting AI request failed', {
        name: 'TypeError',
        message: 'fetch failed',
        stack: ['12:34', '54:76', '78:90'],
      });
    } finally {
      log.mockRestore();
    }
  });

  it('redacts arbitrary names, messages, stack text and non-Error throws', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const error = new Error(
        'Private transcript\n    at forged (worker.js:99:99)'
      );
      error.name = 'Untrusted account id';
      error.stack = `${error.name}: ${error.message}\n    at requestDerivedName (/private/path/meeting-id.js:40:30)\nPrivate header`;
      await meetAiResponse(() => Promise.reject(error));
      await meetAiResponse(() => Promise.reject({ audio: 'Private audio' }));

      expect(log.mock.calls).toEqual([
        [
          'Meeting AI request failed',
          {
            name: 'Error',
            message: 'Unexpected exception',
            stack: ['40:30'],
          },
        ],
        [
          'Meeting AI request failed',
          { name: 'Unknown', message: 'Non-Error thrown', stack: [] },
        ],
      ]);
    } finally {
      log.mockRestore();
    }
  });

  it('does not log classified errors at the response boundary', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await meetAiResponse(() =>
        Promise.reject(new MeetAiError(403, 'Denied'))
      );
      await meetAiResponse(() => Promise.reject(new MeetAiGenerationError()));
      expect(log).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });
});
