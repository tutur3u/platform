import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  authority: vi.fn(),
  attestation: vi.fn(),
  env: vi.fn(),
  gate: vi.fn(),
  room: vi.fn(),
  workspace: vi.fn(),
  getUserById: vi.fn(),
  meetSettings: vi.fn(),
  aiConsent: vi.fn(),
  viewer: vi.fn(),
  receiptRead: vi.fn(),
  recoveryAvailable: vi.fn(),
  reconcile: vi.fn(),
  stage: vi.fn(),
  credits: vi.fn(),
  cap: vi.fn(),
  model: vi.fn(),
  bill: vi.fn(),
  credentialContext: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(async () => ({
    auth: { admin: { getUserById: f.getUserById } },
    schema: () => ({
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: null, error: null }),
          }),
        }),
      }),
    }),
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: f.workspace }) }),
    }),
  })),
}));
vi.mock('./demo-authority', () => ({ readMiraDemoAuthority: f.authority }));
vi.mock('./meet-ai-credential-context', () => ({
  meetAiCredentialContext: f.credentialContext,
}));
vi.mock('../../workspace-settings/server', () => ({
  readWorkspaceMeetSettings: f.meetSettings,
}));
vi.mock('./mira-attestation', () => ({
  readMiraAdultAttestation: f.attestation,
  readMiraWorkspaceOwnerId: async () => 'owner',
}));
vi.mock('../../meeting-ai/server/workspace-gate', () => ({
  meetAiGateEnv: f.env,
  passesMeetAiOperatorControls: f.gate,
}));
async function mockedRoomRoute(
  _request: Request,
  _meetingId: string,
  work: (actor: unknown) => Promise<unknown>
) {
  try {
    return Response.json(await work(f.viewer() ?? access));
  } catch (error) {
    const problem = error as { status?: number; code?: string };
    if (!problem.status) throw error;
    return Response.json({ code: problem.code }, { status: problem.status });
  }
}
vi.mock('../../call/server/room-service', () => ({
  callRoomService: f.room,
  personalWorkspace: vi.fn(),
  roomRoute: mockedRoomRoute,
  meetCallRoomRoute: (
    request: Request,
    id: string,
    _allowGuest: boolean,
    work: (access: unknown) => Promise<unknown>
  ) => mockedRoomRoute(request, id, work),
}));
vi.mock('../../call/server/ai-data-consent', () => ({
  requireMeetAiDataConsent: f.aiConsent,
}));
vi.mock('next/server', () => ({ connection: async () => undefined }));
vi.mock('@tuturuuu/ai/credits/cap-output-tokens', () => ({
  capMaxOutputTokensByCredits: f.cap,
}));
vi.mock('@tuturuuu/ai/credits/check-credits', () => ({
  checkAiCredits: f.credits,
}));
vi.mock('@tuturuuu/ai/meetings/chat', () => ({ answerMeetChat: vi.fn() }));
vi.mock('@tuturuuu/ai/meetings/workspace-tools', () => ({
  createMeetWorkspaceTools: vi.fn(),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: vi.fn(),
  verifyWorkspaceMembershipType: vi.fn(async () => ({ ok: false })),
}));
vi.mock('@tuturuuu/meet-core/parley/repository', () => ({
  getScenarioPrompt: vi.fn(),
}));
vi.mock('../../call/server/chat-billing', () => ({
  billMeetChat: f.bill,
  withObservedUsage: vi.fn(),
}));
vi.mock('../../call/server/room-chat-billing-receipt', async (load) => {
  const actual =
    await load<typeof import('../../call/server/room-chat-billing-receipt')>();
  return {
    ...actual,
    readRoomChatBilling: f.receiptRead,
    roomChatRecoveryAvailable: f.recoveryAvailable,
    reconcileRoomChatBilling: f.reconcile,
    finalizeRoomChatBilling: f.stage,
  };
});
vi.mock('../../call/server/chat-model', () => ({ getMeetChatModel: f.model }));
vi.mock('../../call/lib/call-access', () => ({
  MeetCallAccessError: class extends Error {
    constructor(
      public status: number,
      message: string,
      public code?: string
    ) {
      super(message);
    }
  },
}));

import {
  readRoomMiraAvailability,
  requireRoomMiraAuthority,
  requireRoomMiraFence,
} from './room-mira-authority';
import { POST as assistantPost } from '../../../routes/api/meet-call/[meetingId]/assistant/route';
import { POST as reviewPost } from '../../../routes/api/meet-call/[meetingId]/assistant/review/route';

const WS = '00000000-0000-4000-8000-0000000000a1';
const access = {
  user: { id: 'requester' },
  canReadWorkspace: true,
  meeting: { id: 'meeting', ws_id: WS },
} as never;
const stored = {
  workspaceId: WS,
  actorId: 'owner',
  attestedAt: 1000,
  termsVersion: '2026-11-29',
  audience: 'adults-only',
};

beforeEach(() => {
  vi.resetAllMocks();
  f.recoveryAvailable.mockResolvedValue(true);
  f.credentialContext.mockResolvedValue({
    broker: null,
    brokerPolicy: 'legacy-env',
    environmentKey: () => 'synthetic-key',
  });
  f.env.mockResolvedValue({
    MEET_AI_DISABLED: 'false',
    GOOGLE_GENERATIVE_AI_API_KEY: 'synthetic-key',
  });
  f.gate.mockReturnValue(true);
  f.workspace.mockResolvedValue({
    data: { creator_id: 'owner', deleted: false },
    error: null,
  });
  f.attestation.mockResolvedValue(stored);
  f.meetSettings.mockResolvedValue({ roomMiraEnabled: true });
  f.authority.mockResolvedValue({
    allowed: true,
    authority: 'workspace-admin',
    payer: 'account',
  });
});

it('bills the meeting workspace for paid requesters and staff', async () => {
  await expect(requireRoomMiraAuthority(access)).resolves.toEqual({
    payer: 'account',
    billingWorkspaceId: WS,
    apiKey: 'synthetic-key',
  });
  expect(f.authority).toHaveBeenCalledWith(
    expect.objectContaining({
      accountId: 'requester',
      workspaceId: WS,
      meetingId: 'meeting',
      workspaceMember: true,
      disabledBinding: 'false',
    })
  );
  f.authority.mockResolvedValue({
    allowed: true,
    authority: 'verified-personal',
    payer: 'tuturuuu',
  });
  await expect(requireRoomMiraAuthority(access)).resolves.toMatchObject({
    payer: 'tuturuuu',
    billingWorkspaceId: WS,
  });
});

it('maps authority and provider denials', async () => {
  for (const [reason, code] of [
    ['disabled', 'MIRA_DEPLOYMENT_DISABLED'],
    ['workspace', 'terms_required'],
    ['account', 'MIRA_ACCOUNT_UNAVAILABLE'],
    ['membership', 'MIRA_ACCOUNT_UNAVAILABLE'],
  ]) {
    f.authority.mockResolvedValueOnce({ allowed: false, reason });
    await expect(requireRoomMiraAuthority(access)).rejects.toMatchObject({
      status: 403,
      code,
    });
  }
  f.env.mockResolvedValue({ MEET_AI_DISABLED: 'false' });
  await expect(requireRoomMiraAuthority(access)).rejects.toMatchObject({
    status: 503,
  });
});

it('rejects a declaration written by a manager or former owner', async () => {
  f.attestation.mockResolvedValue({ ...stored, actorId: 'manager' });
  expect(await readRoomMiraAvailability(access)).toBe(false);
});

it('requires a current acceptance and the requester to be on', async () => {
  // Others still deciding never block the requester.
  f.room.mockResolvedValue({ ready: false, status: { included: 3 } });
  await expect(requireRoomMiraFence(access)).rejects.toMatchObject({
    status: 409,
    code: 'MIRA_ROOM_CONSENT_REQUIRED',
  });
  expect(f.room).toHaveBeenCalledWith(access, { action: 'mira.room.read' });
  f.room.mockResolvedValue({});
  await expect(requireRoomMiraFence(access)).rejects.toMatchObject({
    status: 409,
  });
  f.room.mockResolvedValue({ fence: { ready: true } });
  await expect(requireRoomMiraFence(access)).rejects.toMatchObject({
    status: 409,
  });
  f.room.mockResolvedValue({ ready: true, status: { included: 1 } });
  await expect(requireRoomMiraFence(access)).resolves.toBeUndefined();
});

const params = { params: Promise.resolve({ meetingId: 'meeting' }) };
const post = (body: object) =>
  new Request('https://meet.example.invalid/api', {
    method: 'POST',
    body: JSON.stringify(body),
  });

it.each([
  { state: 'disabled', status: 403, code: 'room_mira_disabled' },
  { state: 'unreadable', status: 503, code: 'temporary_error_retry' },
])(
  'blocks generation and review when the active meeting workspace setting is $state',
  async ({ state, status, code }) => {
    await expect(requireRoomMiraAuthority(access)).resolves.toMatchObject({
      billingWorkspaceId: WS,
    });
    f.room.mockResolvedValue({ ready: true });
    if (state === 'disabled')
      f.meetSettings.mockResolvedValue({ roomMiraEnabled: false });
    else f.meetSettings.mockRejectedValue(new Error('synthetic'));

    for (const response of [
      await assistantPost(post({ messageId: 'message' }), params),
      await reviewPost(
        post({ messageId: 'message', revision: 1, action: 'approve' }),
        params
      ),
    ]) {
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual({ code });
    }
    expect(f.room).not.toHaveBeenCalled();
    expect(f.aiConsent).toHaveBeenCalledTimes(1);
    expect(f.meetSettings).toHaveBeenNthCalledWith(2, WS);
    expect(f.meetSettings).toHaveBeenNthCalledWith(3, WS);
  }
);

it('offers the notice only when the deployment, gate, attestation and provider allow it', async () => {
  expect(await readRoomMiraAvailability(access)).toBe(true);
  f.gate.mockReturnValueOnce(false);
  expect(await readRoomMiraAvailability(access)).toBe(false);
  f.attestation.mockResolvedValueOnce(null);
  expect(await readRoomMiraAvailability(access)).toBe(false);
  f.attestation.mockRejectedValueOnce(new Error('synthetic'));
  expect(await readRoomMiraAvailability(access)).toBe(false);
  // A workspace that turned room Mira off in its Meet settings offers none,
  // and an unreadable setting reads as off.
  f.meetSettings.mockResolvedValueOnce({ roomMiraEnabled: false });
  expect(await readRoomMiraAvailability(access)).toBe(false);
  f.meetSettings.mockRejectedValueOnce(new Error('synthetic'));
  expect(await readRoomMiraAvailability(access)).toBe(false);
  for (const env of [
    { MEET_AI_DISABLED: 'true', GOOGLE_GENERATIVE_AI_API_KEY: 'k' },
    { MEET_AI_DISABLED: 'false' },
    undefined,
  ]) {
    f.env.mockResolvedValueOnce(env);
    expect(await readRoomMiraAvailability(access)).toBe(false);
  }
});

afterEach(() => vi.unstubAllEnvs());

it('rejects an unconfirmed Meet account before requesting the room fence', async () => {
  vi.stubEnv('MEET_UX_V2', 'true');
  f.getUserById.mockResolvedValue({
    data: { user: { id: 'requester', app_metadata: {} } },
  });
  f.room.mockResolvedValue({ ready: true });
  await expect(requireRoomMiraFence(access)).rejects.toMatchObject({
    status: 403,
    code: 'MIRA_ACCOUNT_CONFIRMATION_REQUIRED',
  });
  expect(f.room).not.toHaveBeenCalled();
});

const guest = {
  guest: true,
  user: { id: 'guest-actor' },
  meeting: { id: 'meeting', ws_id: WS, creator_id: 'host' },
};

it.each([
  ['account', access, 'requester', false],
  ['guest', guest, 'host', false],
  ['failed guest', guest, 'host', true],
] as const)(
  'uses the hosting workspace and closes the room reservation for a %s turn',
  async (_kind, viewer, billingActorId, fails) => {
    vi.stubEnv('MEET_UX_V2', 'false');
    f.viewer.mockReturnValue(viewer);
    f.env.mockResolvedValue({
      MEET_MIRA_ATTENDEE_ENABLED: 'true',
      MEET_AI_DISABLED: 'false',
      GOOGLE_GENERATIVE_AI_API_KEY: 'synthetic-key',
    });
    f.authority.mockResolvedValue({ allowed: false, reason: 'account' });
    f.room
      .mockResolvedValueOnce({ ready: true })
      .mockResolvedValueOnce({
        chat: [],
        prompt: '@Mira question',
        meetingContext: {
          observedAt: '2026-11-30T00:00:00Z',
          participantCount: 1,
          deviceCount: 1,
          participants: [],
        },
      })
      .mockResolvedValueOnce({ ok: true });
    f.model.mockResolvedValue({ id: 'google/test' });
    f.credits.mockResolvedValue({ allowed: true, remainingCredits: 100 });
    f.cap.mockResolvedValue(128);
    if (fails)
      f.bill.mockRejectedValue(
        Object.assign(new Error('Answer failed'), { status: 500 })
      );
    else f.bill.mockResolvedValue({ text: 'Room answer', costUsd: 0.001 });
    const response = await assistantPost(
      new Request('https://meet.tuturuuu.com/api/meet-call/meeting/assistant', {
        method: 'POST',
        body: JSON.stringify({ attendee: true, messageId: 'question' }),
      }),
      { params: Promise.resolve({ meetingId: 'meeting' }) }
    );
    expect(response.status).toBe(fails ? 500 : 200);
    expect(f.model).toHaveBeenCalledWith(WS);
    expect(f.credits).toHaveBeenCalledWith(
      WS,
      'google/test',
      'chat',
      expect.objectContaining({ userId: billingActorId })
    );
    expect(f.bill).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: WS,
        userId: billingActorId,
        requestId: `meet-attendee:meeting:${_kind === 'account' ? 'requester' : 'guest-actor'}:question`,
        allowSearch: false,
      }),
      expect.any(Function)
    );
    expect(f.room).toHaveBeenLastCalledWith(viewer, {
      action: 'ai.finish',
      messageId: 'question',
      ...(fails ? { costUsd: 0 } : { body: 'Room answer', costUsd: 0.001 }),
    });
  }
);

it.each([{ action: 'mira.invite' }, { messageId: 'legacy-question' }])(
  'denies guest access to %j',
  async (body) => {
    f.viewer.mockReturnValue(guest);
    const response = await assistantPost(
      new Request('https://meet.tuturuuu.com/api/meet-call/meeting/assistant', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ meetingId: 'meeting' }) }
    );
    expect(response.status).toBe(401);
    expect(f.room).not.toHaveBeenCalled();
    expect(f.bill).not.toHaveBeenCalled();
  }
);

it('checks hosting workspace credits before admitting an attendee turn', async () => {
  vi.stubEnv('MEET_UX_V2', 'false');
  f.env.mockResolvedValue({
    MEET_MIRA_ATTENDEE_ENABLED: 'true',
    MEET_AI_DISABLED: 'false',
    GOOGLE_GENERATIVE_AI_API_KEY: 'synthetic-key',
  });
  f.room.mockResolvedValue({ ready: true });
  f.model.mockResolvedValue({ id: 'google/test' });
  f.credits.mockResolvedValue({ allowed: false, remainingCredits: 0 });
  const response = await assistantPost(
    new Request('https://meet.tuturuuu.com/api/meet-call/meeting/assistant', {
      method: 'POST',
      body: JSON.stringify({ attendee: true, messageId: 'question' }),
    }),
    { params: Promise.resolve({ meetingId: 'meeting' }) }
  );
  expect(response.status).toBe(403);
  await expect(response.json()).resolves.toMatchObject({
    code: 'MIRA_CREDITS_UNAVAILABLE',
  });
  expect(f.room).toHaveBeenCalledTimes(1);
  expect(f.room).toHaveBeenCalledWith(access, { action: 'mira.room.read' });
  expect(f.bill).not.toHaveBeenCalled();
});

it('refuses an attendee turn when the broker context is unreadable', async () => {
  vi.stubEnv('MEET_UX_V2', 'false');
  f.env.mockResolvedValue({
    MEET_MIRA_ATTENDEE_ENABLED: 'true',
    MEET_AI_DISABLED: 'false',
    GOOGLE_GENERATIVE_AI_API_KEY: 'synthetic-key',
  });
  f.credentialContext.mockResolvedValue({
    broker: null,
    brokerPolicy: 'required',
    environmentKey: () => undefined,
  });
  f.model.mockResolvedValue({ id: 'google/test' });
  f.credits.mockResolvedValue({ allowed: true, remainingCredits: 100 });
  f.cap.mockResolvedValue(128);
  f.room
    .mockResolvedValueOnce({ ready: true })
    .mockResolvedValueOnce({
      chat: [],
      prompt: '@Mira question',
      meetingContext: {
        observedAt: '2026-11-30T00:00:00Z',
        participantCount: 1,
        deviceCount: 1,
        participants: [],
      },
    })
    .mockResolvedValueOnce({ ok: true });

  const response = await assistantPost(
    post({ attendee: true, messageId: 'question' }),
    params
  );
  expect(response.status).toBe(503);
  await expect(response.json()).resolves.toMatchObject({
    code: 'provider_not_configured',
  });
  expect(f.bill).not.toHaveBeenCalled();
  expect(f.room).toHaveBeenLastCalledWith(access, {
    action: 'ai.finish',
    messageId: 'question',
    costUsd: 0,
  });
});

it('reconciles a stopped room answer without retrying generation or publishing it', async () => {
  f.env.mockResolvedValue({ MEET_MIRA_ATTENDEE_ENABLED: 'true' });
  f.viewer.mockReturnValue(guest);
  const receipt = {
    runId: 'previous-room-run',
    status: 'succeeded',
    actualCredits: 2,
    providerCostUsd: 0.001,
  };
  f.receiptRead.mockResolvedValue(receipt);
  f.room.mockResolvedValue({ ok: true });
  f.reconcile.mockResolvedValue('succeeded');
  const response = await assistantPost(
    new Request('https://meet.tuturuuu.com/api/meet-call/meeting/assistant', {
      method: 'POST',
      body: JSON.stringify({ attendee: true, messageId: 'question' }),
    }),
    { params: Promise.resolve({ meetingId: 'meeting' }) }
  );
  expect(response.status).toBe(409);
  expect(f.reconcile).toHaveBeenCalledWith(
    {
      meetingId: 'meeting',
      actorId: 'host',
      requesterId: 'guest-actor',
      workspaceId: WS,
      messageId: 'question',
    },
    receipt
  );
  expect(f.room).toHaveBeenCalledExactlyOnceWith(guest, {
    action: 'ai.finish',
    messageId: 'question',
    costUsd: 0.001,
  });
  expect(f.bill).not.toHaveBeenCalled();
});

it('refuses attendee generation before reserving credits when recovery is unavailable', async () => {
  f.env.mockResolvedValue({
    MEET_MIRA_ATTENDEE_ENABLED: 'true',
    MEET_AI_DISABLED: 'false',
    GOOGLE_GENERATIVE_AI_API_KEY: 'synthetic-key',
  });
  f.viewer.mockReturnValue(guest);
  f.recoveryAvailable.mockResolvedValue(false);
  const response = await assistantPost(
    new Request('https://meet.tuturuuu.com/api/meet-call/meeting/assistant', {
      method: 'POST',
      body: JSON.stringify({ attendee: true, messageId: 'question' }),
    }),
    { params: Promise.resolve({ meetingId: 'meeting' }) }
  );
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({
    code: 'MIRA_ATTENDEE_RECOVERY_UNAVAILABLE',
  });
  expect(f.bill).not.toHaveBeenCalled();
  expect(f.room).not.toHaveBeenCalled();
});
