import { beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  access: null as Record<string, unknown> | null,
  room: vi.fn(),
  checkCredits: vi.fn(),
  requireDataConsent: vi.fn(),
  readChoice: vi.fn(),
  requireChoice: vi.fn(),
  readAuthority: vi.fn(),
  readSettings: vi.fn(),
  workspaceAllowsSearch: vi.fn(),
  doFetch: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/meet-core/runtime', () => ({ MEETING_APP: 'meet' }));
vi.mock('@opennextjs/cloudflare', () => ({
  getCloudflareContext: async () => ({
    env: {
      MEET_LIVE: {
        idFromName: (name: string) => ({ name }),
        get: (id: { name: string }) => ({
          fetch: (url: string, init?: RequestInit) =>
            f.doFetch(id.name, url, init),
        }),
      },
      MEET_REALTIME_TOKEN_SECRET: [
        'test',
        'live',
        'route',
        'secret',
        '0123456789',
      ].join('-'),
      GOOGLE_GENERATIVE_AI_API_KEY: 'test-google-key',
      MEET_AI_DISABLED: 'false',
    },
  }),
}));
vi.mock('@tuturuuu/meet-core/features/call/server/room-service', () => ({
  callRoomService: f.room,
  roomRoute: async (
    _request: Request,
    _meetingId: string,
    run: (access: unknown) => Promise<unknown>
  ) => {
    try {
      return Response.json(await run(f.access));
    } catch (error) {
      const status =
        typeof (error as { status?: unknown })?.status === 'number'
          ? (error as { status: number }).status
          : 500;
      const message = error instanceof Error ? error.message : 'Error';
      return Response.json({ error: message }, { status });
    }
  },
}));
vi.mock('@tuturuuu/ai/credits/check-credits', () => ({
  checkAiCredits: f.checkCredits,
}));
vi.mock('../../../../features/call/server/ai-data-consent', () => ({
  requireMeetAiDataConsent: f.requireDataConsent,
}));
vi.mock('../../../../features/call/server/mira-search-flag', () => ({
  isMeetMiraSearchEnabled: () => true,
}));
vi.mock('@tuturuuu/ai/tools/workspace-search-policy', () => ({
  workspaceAllowsGoogleSearch: f.workspaceAllowsSearch,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({}),
}));
vi.mock(
  '../../../../features/live-assistant/server/account-confirmation',
  () => ({
    readMiraAccountConfirmation: async () => 'confirmed',
    requireMiraAccountConfirmation: async () => undefined,
    usesMiraAccountConfirmation: () => false,
  })
);
vi.mock('../../../../features/live-assistant/server/demo-authority', () => ({
  readMiraDemoAuthority: f.readAuthority,
}));
vi.mock('../../../../features/live-assistant/server/meet-ai-settings', () => ({
  readRoomAiSettings: f.readSettings,
  resolveRoomAiPayer: vi.fn(),
}));
vi.mock('../../../../features/live-assistant/server/private-consent', () => ({
  readPrivateMiraChoice: f.readChoice,
  recordPrivateMiraChoice: vi.fn(),
  requirePrivateMiraChoice: f.requireChoice,
  stopPrivateMiraSessions: vi.fn(),
}));
vi.mock(
  '../../../../features/live-assistant/server/private-share',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('../../../../features/live-assistant/server/private-share')
      >();
    return {
      ...actual,
      readPrivateMiraShare: vi.fn(),
      setPrivateMiraShare: vi.fn(),
    };
  }
);

import { verifyLiveSession } from '@tuturuuu/meet-core/features/live-assistant/token';

const MEETING_ID = '00000000-0000-4000-8000-000000000010';
const WS_ID = '00000000-0000-4000-8000-000000000020';
const USER_ID = '00000000-0000-4000-8000-000000000030';
const SESSION_ID = '00000000-0000-4000-8000-000000000040';
const SECRET = ['test', 'live', 'route', 'secret', '0123456789'].join('-');

function makeAccess(scenarioSessionMode: 'dedicated' | 'activity' | null) {
  return {
    user: { id: USER_ID },
    guest: false,
    isHost: true,
    canReadWorkspace: true,
    displayName: 'Host',
    scenarioRoom: scenarioSessionMode === 'dedicated',
    scenarioSessionMode,
    meeting: {
      id: MEETING_ID,
      ws_id: WS_ID,
      creator_id: USER_ID,
      name: 'Negotiation',
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  f.access = makeAccess('activity');
  f.requireDataConsent.mockResolvedValue(undefined);
  f.readChoice.mockResolvedValue({ admitted: true, language: 'en-US' });
  f.requireChoice.mockResolvedValue({ version: 'private-v1', revision: 1 });
  f.readAuthority.mockResolvedValue({
    allowed: true,
    authority: 'verified-personal',
  });
  f.readSettings.mockResolvedValue(null);
  f.checkCredits.mockResolvedValue({ allowed: true });
  f.workspaceAllowsSearch.mockResolvedValue(true);
  f.room.mockResolvedValue({ ok: true });
});

describe('INV-20: POST /api/meet-live/[meetingId] stamps server-side scenario claim and checks resume parity', () => {
  it('start stamps claims.scenario=true, disables webSearch, and sends scenarioInstructions=undefined', async () => {
    const initializedPayloads: Array<Record<string, unknown>> = [];
    f.doFetch.mockImplementation(
      async (_name: string, url: string, init?: RequestInit) => {
        if (url.endsWith('/initialize') && typeof init?.body === 'string') {
          initializedPayloads.push(JSON.parse(init.body));
        }
        return Response.json({ ok: true });
      }
    );

    const { POST } = await import('./route');
    const response = await POST(
      new Request(`https://meet.test/api/meet-live/${MEETING_ID}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'start',
          mode: 'personal',
          timezone: 'UTC',
        }),
      }),
      { params: Promise.resolve({ meetingId: MEETING_ID }) }
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as { token: string };
    const verified = verifyLiveSession(body.token, SECRET);
    expect(verified).toMatchObject({
      app: 'meet',
      scenario: true,
      mode: 'personal',
      meetingId: MEETING_ID,
      ownerId: USER_ID,
    });
    expect(verified?.webSearch).toBeUndefined();
    expect(initializedPayloads).toHaveLength(1);
    expect(initializedPayloads[0]?.claims).toMatchObject({
      app: 'meet',
      scenario: true,
    });
    const claimsPayload = initializedPayloads[0]?.claims as
      | Record<string, unknown>
      | undefined;
    expect(claimsPayload?.webSearch).toBeUndefined();
    expect(initializedPayloads[0]?.scenarioInstructions).toBeUndefined();
  });

  it('resume rejects with 403 when saved claims scenario state disagrees with the room', async () => {
    // Saved session was started before a scenario locked (scenario=undefined),
    // but room is now in activity scenario mode.
    f.access = makeAccess('activity');
    f.doFetch.mockResolvedValueOnce(
      Response.json({
        audience: 'meet-live',
        app: 'meet',
        sessionId: SESSION_ID,
        meetingId: MEETING_ID,
        ownerId: USER_ID,
        billingWorkspaceId: WS_ID,
        mode: 'personal',
        consentVersion: 'private-v1',
        consentRevision: 1,
        expiresAt: Date.now() + 60_000,
      })
    );

    const { POST } = await import('./route');
    const mismatched = await POST(
      new Request(`https://meet.test/api/meet-live/${MEETING_ID}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'resume', sessionId: SESSION_ID }),
      }),
      { params: Promise.resolve({ meetingId: MEETING_ID }) }
    );
    expect(mismatched.status).toBe(403);

    // Matching scenario claims succeeds on resume.
    f.doFetch.mockResolvedValueOnce(
      Response.json({
        audience: 'meet-live',
        app: 'meet',
        scenario: true,
        inputSource: 'private-microphone',
        sessionId: SESSION_ID,
        meetingId: MEETING_ID,
        ownerId: USER_ID,
        billingWorkspaceId: WS_ID,
        mode: 'personal',
        consentVersion: 'private-v1',
        consentRevision: 1,
        expiresAt: Date.now() + 60_000,
      })
    );
    const matched = await POST(
      new Request(`https://meet.test/api/meet-live/${MEETING_ID}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'resume', sessionId: SESSION_ID }),
      }),
      { params: Promise.resolve({ meetingId: MEETING_ID }) }
    );
    expect(matched.status).toBe(200);
  });
});
