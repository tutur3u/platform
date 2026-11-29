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
}));
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(async () => ({
    auth: { admin: { getUserById: f.getUserById } },
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: f.workspace }) }),
    }),
  })),
}));
vi.mock('./demo-authority', () => ({ readMiraDemoAuthority: f.authority }));
vi.mock('../../workspace-settings/server', () => ({
  readWorkspaceMeetSettings: f.meetSettings,
}));
vi.mock('./mira-attestation', () => ({
  readMiraAdultAttestation: f.attestation,
}));
vi.mock('../../meeting-ai/server/workspace-gate', () => ({
  meetAiGateEnv: f.env,
  isMeetAiEnabledForWorkspace: f.gate,
}));
vi.mock('../../call/server/room-service', () => ({
  callRoomService: f.room,
  personalWorkspace: vi.fn(),
  roomRoute: async (
    _request: Request,
    _meetingId: string,
    work: (actor: typeof access) => Promise<unknown>
  ) => {
    try {
      return Response.json(await work(access));
    } catch (error) {
      const problem = error as { status?: number; code?: string };
      if (!problem.status) throw error;
      return Response.json({ code: problem.code }, { status: problem.status });
    }
  },
}));
vi.mock('../../call/server/ai-data-consent', () => ({
  requireMeetAiDataConsent: f.aiConsent,
}));
vi.mock('next/server', () => ({ connection: async () => undefined }));
vi.mock('@tuturuuu/ai/credits/cap-output-tokens', () => ({
  capMaxOutputTokensByCredits: vi.fn(),
}));
vi.mock('@tuturuuu/ai/credits/check-credits', () => ({
  checkAiCredits: vi.fn(),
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
  billMeetChat: vi.fn(),
  withObservedUsage: vi.fn(),
}));
vi.mock('../../call/server/chat-model', () => ({ getMeetChatModel: vi.fn() }));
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
  audience: 'adults-only',
};

beforeEach(() => {
  vi.resetAllMocks();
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

it('bills the meeting workspace for paid requesters and root for staff', async () => {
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
    billingWorkspaceId: '00000000-0000-0000-0000-000000000000',
  });
});

it('maps denials and always requires the stored 18+ attestation', async () => {
  for (const [reason, code] of [
    ['disabled', 'MIRA_DEPLOYMENT_DISABLED'],
    ['workspace', 'MIRA_WORKSPACE_UNAVAILABLE'],
    ['account', 'MIRA_ACCOUNT_UNAVAILABLE'],
    ['membership', 'MIRA_ACCOUNT_UNAVAILABLE'],
  ]) {
    f.authority.mockResolvedValueOnce({ allowed: false, reason });
    await expect(requireRoomMiraAuthority(access)).rejects.toMatchObject({
      status: 403,
      code,
    });
  }
  // A staff-owned Personal workspace still needs its attestation for room content.
  f.authority.mockResolvedValue({
    allowed: true,
    authority: 'verified-personal',
    payer: 'tuturuuu',
  });
  f.attestation.mockResolvedValue(null);
  await expect(requireRoomMiraAuthority(access)).rejects.toMatchObject({
    status: 403,
    code: 'MIRA_WORKSPACE_UNAVAILABLE',
  });
  f.attestation.mockResolvedValue(stored);
  f.env.mockResolvedValue({ MEET_AI_DISABLED: 'false' });
  await expect(requireRoomMiraAuthority(access)).rejects.toMatchObject({
    status: 503,
  });
});

it('rejects a declaration written by a manager or former owner', async () => {
  f.attestation.mockResolvedValue({ ...stored, actorId: 'manager' });
  await expect(requireRoomMiraAuthority(access)).rejects.toMatchObject({
    status: 403,
    code: 'MIRA_WORKSPACE_UNAVAILABLE',
  });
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

it.each(['disabled', 'unreadable'])(
  'blocks generation and review when the active meeting workspace setting is %s',
  async (state) => {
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
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({
        code: 'MIRA_WORKSPACE_UNAVAILABLE',
      });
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
