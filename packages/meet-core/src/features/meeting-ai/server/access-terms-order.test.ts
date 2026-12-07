import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  membership: vi.fn(),
  admin: vi.fn(),
  availability: vi.fn(),
  scenario: vi.fn(async () => false),
  scenarioMode: vi.fn(),
  parleyAccess: vi.fn(async () => false),
}));
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/meet-core/parley/repository', () => ({
  isParleySession: mocks.scenario,
}));
vi.mock('../../../scenario/session', () => ({
  getScenarioSessionMode: mocks.scenarioMode,
}));
vi.mock('../../../parley-access', () => ({
  hasParleyAccess: mocks.parleyAccess,
}));
vi.mock('./room-access', () => ({ canReadSharedMeetingNotes: vi.fn() }));
vi.mock('./transcription-availability', () => ({
  readMeetTranscriptionAvailability: mocks.availability,
}));
vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: mocks.user,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.admin,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  resolveWorkspaceIdForPrincipal: async ({ wsId }: { wsId: string }) => wsId,
  verifyWorkspaceMembershipType: mocks.membership,
}));

import { meetAiAccess, meetAiResponse } from './access';

const WS = '00000000-0000-4000-8000-0000000000aa';
const MEETING = '00000000-0000-4000-8000-000000000001';
const params = { params: Promise.resolve({ wsId: WS, meetingId: MEETING }) };
const post = () =>
  new Request(`https://meet.tuturuuu.com/api/meet-ai/${WS}/${MEETING}`, {
    method: 'POST',
    headers: { origin: 'https://meet.tuturuuu.com' },
  });

function meetingBy(creator: string) {
  const query = {
    select: vi.fn(),
    eq: vi.fn(),
    maybeSingle: vi.fn().mockResolvedValue({
      data: { id: MEETING, creator_id: creator, ws_id: WS, time: null },
      error: null,
    }),
  };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  mocks.admin.mockResolvedValue({ from: () => query });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.scenario.mockResolvedValue(false);
  mocks.scenarioMode.mockImplementation(async (id: string) =>
    (await mocks.scenario(id)) ? 'dedicated' : null
  );
  mocks.parleyAccess.mockResolvedValue(false);
  mocks.user.mockResolvedValue({ id: 'actor', email: null });
  mocks.membership.mockResolvedValue({ ok: true });
  // The workspace has not accepted the current terms.
  mocks.availability.mockResolvedValue({
    available: false,
    reason: 'audience',
    code: 'terms_required',
  });
});

it.each([
  ['a participant who is not the host', 'other', { ok: true }],
  ['a host who lost workspace access', 'actor', { ok: false }],
] as const)(
  'refuses %s before revealing the workspace terms status',
  async (_label, creator, membership) => {
    meetingBy(creator);
    mocks.membership.mockResolvedValue(membership);
    const response = await meetAiResponse(() =>
      meetAiAccess(post(), params, true)
    );
    expect(response.status).toBe(403);
    const body = await response.json();
    expect(body.code).not.toBe('MEET_AI_WORKSPACE_NOT_ENABLED');
    // Only the generic meeting refusal, never the workspace terms state.
    expect(body.refusal ?? { code: 'meeting_unavailable' }).toEqual({
      code: 'meeting_unavailable',
    });
    expect(JSON.stringify(body)).not.toMatch(/terms/i);
    expect(mocks.availability).not.toHaveBeenCalled();
  }
);

it('INV-12: refuses unauthorized facilitator or attendee on a dedicated scenario room before reading workspace terms', async () => {
  meetingBy('actor');
  mocks.scenarioMode.mockResolvedValueOnce('dedicated');
  mocks.parleyAccess.mockResolvedValueOnce(false);
  const response = await meetAiResponse(() =>
    meetAiAccess(post(), params, true)
  );
  expect(response.status).toBe(403);
  expect(mocks.availability).not.toHaveBeenCalled();

  meetingBy('other');
  mocks.scenarioMode.mockResolvedValueOnce('dedicated');
  mocks.parleyAccess.mockResolvedValueOnce(true);
  const attendeeResponse = await meetAiResponse(() =>
    meetAiAccess(post(), params, true)
  );
  expect(attendeeResponse.status).toBe(403);
  expect(mocks.availability).not.toHaveBeenCalled();
});

it('tells the authorized host that the workspace terms are needed', async () => {
  meetingBy('actor');
  const response = await meetAiResponse(() =>
    meetAiAccess(post(), params, true)
  );
  expect(response.status).toBe(403);
  expect(await response.json()).toMatchObject({
    code: 'MEET_AI_WORKSPACE_NOT_ENABLED',
  });
  expect(mocks.availability).toHaveBeenCalledWith(WS);
});

it('authorizes host Stop before checking whether notes can run', async () => {
  meetingBy('actor');
  // The action handler looks up the host-owned session and fences it before
  // surfacing any workspace refusal from the notes path.
  const stop = 'finish';
  await expect(meetAiAccess(post(), params, stop)).resolves.toMatchObject({
    canManage: true,
  });
  expect(mocks.availability).not.toHaveBeenCalled();
  meetingBy('other');
  await expect(meetAiAccess(post(), params, stop)).rejects.toMatchObject({
    status: 403,
  });
});
