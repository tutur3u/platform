import { passesMeetAiOperatorControls } from '@tuturuuu/realtime/meet';
import { beforeEach, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  credits: vi.fn(),
  cloudflare: vi.fn(),
  fetch: vi.fn(),
  callRoom: vi.fn(),
  sign: vi.fn(),
  authorized: true,
  host: true,
  member: true,
  /** The room's answer to whether the caller is a room admin. */
  roomAdmin: false,
  payer: 'account' as 'account' | 'tuturuuu',
  choice: null as null | {
    choice: string;
    accountId: string;
    meetingId: string;
    version: string;
    recordedAt: number;
    revision: number;
  },
  sessions: [] as string[],
  /** The room's meeting language, as `mira.private.read` reports it. */
  language: undefined as string | undefined,
  claims: {} as Record<string, unknown>,
  order: [] as string[],
}));
async function roomRoute(
  _request: Request,
  id: string,
  work: (access: unknown) => Promise<unknown>
) {
  try {
    return Response.json(
      await work({
        user: { id: '00000000-0000-4000-8000-000000000001' },
        canReadWorkspace: mocks.member,
        isHost: mocks.host,
        displayName: 'Synthetic person',
        meeting: {
          id,
          ws_id: '00000000-0000-4000-8000-000000000003',
          name: 'Synthetic room',
        },
      })
    );
  } catch (error) {
    return Response.json(
      {
        error: (error as Error).message,
        code: (error as { code?: string }).code,
      },
      { status: (error as { status?: number }).status ?? 500 }
    );
  }
}
export const noRoomAiSettings = () => ({
  from: () => ({
    select: () => ({
      eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
    }),
  }),
});

// vi.mock only hoists from test files, so the module mocks themselves live in
// route.billing.test.ts and route.gate.test.ts; each vi.mock there returns one
// of these factories so both suites mock exactly the same module set.
// private-consent and the workspace gate are intentionally NOT mocked.
export const phaseAModules = {
  supabase: () => ({
    createAdminClient: async () => ({ schema: noRoomAiSettings }),
  }),
  creditAdmission: () => ({ checkAiCredits: mocks.credits }),
  cloudflare: () => ({
    getCloudflareContext: mocks.cloudflare,
  }),
  callAccess: () => ({
    MeetCallAccessError: class extends Error {
      constructor(
        public status: number,
        message: string,
        public code?: string
      ) {
        super(message);
      }
    },
  }),
  roomService: () => ({
    callRoomService: mocks.callRoom,
    markFailureLogged: (error: unknown) => error,
    personalWorkspace: async () => '00000000-0000-4000-8000-000000000003',
    roomServiceFailureAction: () => undefined,
    wasFailureLogged: () => false,
    roomRoute,
    meetCallRoomRoute: (
      request: Request,
      id: string,
      _allowGuest: boolean,
      work: (access: unknown) => Promise<unknown>
    ) => roomRoute(request, id, work),
  }),
  demoAuthority: () => ({
    readMiraDemoAuthority: async (input: {
      workspaceId: string;
      disabledBinding: unknown;
      workspaceMember: boolean;
    }) =>
      mocks.authorized &&
      input.workspaceMember &&
      input.disabledBinding === 'false' &&
      passesMeetAiOperatorControls(
        input.workspaceId,
        (await mocks.cloudflare()).env
      )
        ? { allowed: true, authority: 'verified-personal', payer: mocks.payer }
        : { allowed: false, reason: 'workspace' },
  }),
  token: () => ({
    signLiveSession: mocks.sign,
  }),
};
export const f = mocks;
export const meetingId = '00000000-0000-4000-8000-000000000002';
export const sessionId = '00000000-0000-4000-8000-000000000004';
export const actorId = '00000000-0000-4000-8000-000000000001';
export const version = '2026-11-13-private-v1';
export const call = (
  handler: (
    request: Request,
    context: { params: Promise<{ meetingId: string }> }
  ) => Promise<Response>,
  body: unknown
) =>
  handler(
    new Request(`https://meet.example.test/api/meet-live/${meetingId}`, {
      method: 'POST',
      // Same-origin, as a real browser POST sends it.
      headers: { Origin: 'https://meet.example.test' },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ meetingId }) }
  );
export const bind = (
  disabled: string | undefined,
  overrides?: Record<string, unknown>
) =>
  mocks.cloudflare.mockResolvedValue({
    env: {
      MEET_LIVE: {
        idFromName: (id: string) => id,
        get: () => ({ fetch: mocks.fetch }),
      },
      GOOGLE_GENERATIVE_AI_API_KEY: 'synthetic-key',
      MEET_REALTIME_TOKEN_SECRET: 'synthetic-secret',
      MEET_AI_DISABLED: disabled,
      MEET_AI_PROTECTED_WORKSPACE_IDS: '00000000-0000-4000-8000-0000000000ee',
      ...overrides,
    },
  });
beforeEach(() => {
  vi.resetAllMocks();
  mocks.credits.mockResolvedValue({ allowed: true });
  mocks.authorized = true;
  mocks.host = true;
  mocks.member = true;
  mocks.roomAdmin = false;
  mocks.payer = 'account';
  mocks.sessions = [];
  mocks.language = undefined;
  mocks.order = [];
  mocks.choice = {
    choice: 'continue',
    version,
    meetingId,
    accountId: actorId,
    recordedAt: 1000,
    revision: 1,
  };
  mocks.sign.mockImplementation((claims: Record<string, unknown>) => {
    mocks.order.push('token');
    mocks.claims = claims;
    return 'synthetic-token';
  });
  mocks.fetch.mockImplementation(async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    if (url.endsWith('/initialize')) mocks.claims = body.claims;
    if (body.action === 'stop') mocks.order.push('stop');
    return Response.json(
      url.endsWith('/control') && body.action === 'resume'
        ? mocks.claims
        : { ok: true }
    );
  });
  mocks.callRoom.mockImplementation(
    async (
      _access: unknown,
      input: { action: string; sessionId?: string; choice?: string }
    ) => {
      if (input.action === 'room.admin.status')
        return { roomAdmin: mocks.roomAdmin };
      mocks.order.push(input.action);
      if (input.action === 'mira.private.register')
        mocks.sessions.push(input.sessionId!);
      if (input.action === 'mira.private.ended')
        mocks.sessions = mocks.sessions.filter((id) => id !== input.sessionId);
      if (input.action === 'mira.private.choice')
        mocks.choice = {
          ...mocks.choice!,
          choice: input.choice!,
          version,
          meetingId,
          accountId: actorId,
          recordedAt: 1001,
          revision: (mocks.choice?.revision ?? 0) + 1,
        };
      return {
        version,
        admitted: true,
        choice: mocks.choice,
        sessions: mocks.sessions,
        ...(mocks.language ? { language: mocks.language } : {}),
      };
    }
  );
  bind('false');
});
