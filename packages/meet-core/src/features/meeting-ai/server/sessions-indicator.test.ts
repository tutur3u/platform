import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  generate: vi.fn(),
  indicator: vi.fn(),
  room: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('../../call/lib/call-access', () => ({
  getMeetCallAccess: async () => ({ user: { id } }),
}));
vi.mock('../../call/server/room-service', () => ({
  callRoomService: mocks.room,
}));
vi.mock('./credit-admission', () => ({
  admitMeetCredits: async () => ({ workspaceId: 'payer', allowance: {} }),
}));
// Entitlement and payer are covered by transcript-authority tests.
vi.mock('./transcript-authority', () => ({
  requireMeetTranscriptPayer: async () => ({
    payer: 'account',
    billingWorkspaceId: '00000000-0000-4000-8000-0000000000bb',
  }),
}));
vi.mock('./transcript-fence', () => ({
  consentRequired: () => new Error('MEET_TRANSCRIPT_CONSENT_REQUIRED'),
  requireMeetTranscriptFence: async () => {},
  recordMeetTranscriptSession: mocks.indicator,
  requireMeetNotesSources: async () => {},
}));
vi.mock('./transcript-roster', async (original) => ({
  ...(await original<typeof import('./transcript-roster')>()),
  readTranscriptRoster: async () => new Map(),
}));
vi.mock('./usage-limit', () => ({ enforceMeetAiUsage: async () => {} }));
vi.mock('@opennextjs/cloudflare', () => ({ getCloudflareContext: vi.fn() }));
vi.mock('@tuturuuu/satellite/auth', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({}));
vi.mock('./artifact-billing', () => ({
  generateBilledMeetArtifact: mocks.generate,
}));
vi.mock('@tuturuuu/ai/meetings/gemini', () => ({
  meetNotesSchema: { parse: (value: unknown) => value },
}));
vi.mock('./access', async (original) => ({
  ...(await original<object>()),
  meetAiAccess: mocks.access,
}));

import { MeetAiError, meetAiResponse } from './access';
import { changeMeetAi } from './sessions';

const id = '00000000-0000-4000-8000-000000000001';
const params = { params: Promise.resolve({ wsId: id, meetingId: id }) };

/** Each `from()` call answers with the next result; writes are recorded. */
function dbWith(results: unknown[], checkAvailability = async () => {}) {
  const writes: unknown[] = [];
  const from = vi.fn(() => {
    const result = results.shift();
    const chain: Record<string, unknown> = {};
    for (const key of ['select', 'eq', 'in', 'is', 'order', 'range', 'insert'])
      chain[key] = () => chain;
    chain.update = (value: unknown) => {
      writes.push(value);
      return chain;
    };
    chain.delete = () => {
      writes.push('delete');
      return chain;
    };
    chain.maybeSingle = () => Promise.resolve(result);
    chain.single = () => Promise.resolve(result);
    chain.then = (resolve: (value: unknown) => void) =>
      Promise.resolve(result).then(resolve);
    return chain;
  });
  mocks.access.mockResolvedValue({
    db: { from },
    meetingId: id,
    wsId: id,
    user: { id },
    canManage: true,
    checkAvailability,
  });
  return writes;
}
const result = (data: unknown) => ({ data, error: null });
const request = (body: object) =>
  new Request('https://meet.tuturuuu.com/api/meet-ai/test', {
    method: 'POST',
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.room.mockResolvedValue({ mode: 'room' });
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'test-only');
});

it('shows everyone the indicator when the host starts', async () => {
  dbWith([result({ id })]);
  expect(await changeMeetAi(request({ action: 'start' }), params)).toEqual({
    sessionId: id,
    protocol: 'legacy',
  });
  expect(mocks.indicator).toHaveBeenCalledWith({
    meetingId: id,
    actorId: id,
    sessionId: id,
    active: true,
  });
});

it('removes a started session whose indicator could not be shown', async () => {
  const writes = dbWith([result({ id }), result([{ id }])]);
  mocks.indicator.mockRejectedValue(new MeetAiError(503, 'room down'));
  const response = await meetAiResponse(() =>
    changeMeetAi(request({ action: 'start' }), params)
  );
  expect(response.status).toBe(503);
  // An aborted start leaves no session whose notes look pending.
  expect(writes).toEqual(['delete']);
});

it('keeps the room refusal when it removes an aborted start', async () => {
  const writes = dbWith([result({ id }), result([{ id }])]);
  mocks.indicator.mockRejectedValue(
    new MeetAiError(
      409,
      'MEET_TRANSCRIPT_CONSENT_REQUIRED',
      'MEET_TRANSCRIPT_CONSENT_REQUIRED'
    )
  );
  const response = await meetAiResponse(() =>
    changeMeetAi(request({ action: 'start' }), params)
  );
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({
    code: 'MEET_TRANSCRIPT_CONSENT_REQUIRED',
  });
  expect(writes).toEqual(['delete']);
});

it.each([
  ['refused', { data: null, error: { code: '23503' } }],
  ['not found', result([])],
])(
  'closes an aborted start as failed when its row is %s for removal',
  async (_label, removal) => {
    const createdAt = '2026-01-01T10:00:00.123456+00:00';
    const writes = dbWith([
      result({ id, created_at: createdAt }),
      removal,
      result(null),
    ]);
    mocks.indicator.mockRejectedValue(new MeetAiError(503, 'room down'));
    const response = await meetAiResponse(() =>
      changeMeetAi(request({ action: 'start' }), params)
    );
    expect(response.status).toBe(503);
    expect(writes).toEqual([
      'delete',
      { ended_at: createdAt, notes_status: 'failed' },
    ]);
  }
);

it('clears the indicator when the host stops', async () => {
  dbWith([
    result({
      id,
      notes_status: 'pending',
      notes: null,
      notes_unpriced_attempts: 0,
      ended_at: null,
    }),
    result(null),
    result([]),
    result({ id }),
    result({ id }),
  ]);
  await expect(
    changeMeetAi(
      request({ action: 'finish', sessionId: id, expectedChunks: 0 }),
      params
    )
  ).resolves.toEqual({ sessionId: id });
  expect(mocks.indicator).toHaveBeenCalledWith(
    expect.objectContaining({ sessionId: id, active: false })
  );
});

it('commits the Stop cutoff even when room notification returns 503, then retries the close', async () => {
  const open = { id, notes_status: 'pending', ended_at: null };
  const writes = dbWith([result(open), result(null)]);
  mocks.indicator.mockRejectedValueOnce(
    new MeetAiError(503, 'Room unavailable')
  );
  const finish = () =>
    changeMeetAi(request({ action: 'finish', sessionId: id }), params);
  expect((await meetAiResponse(finish)).status).toBe(503);
  expect(writes).toEqual([{ ended_at: expect.any(String) }]);
  const endedAt = (writes[0] as { ended_at: string }).ended_at;
  dbWith([result({ ...open, ended_at: endedAt })], async () => {
    throw new MeetAiError(503, 'Notes unavailable');
  });
  expect((await meetAiResponse(finish)).status).toBe(503);
  expect(mocks.indicator).toHaveBeenCalledTimes(2);
  expect(mocks.indicator).toHaveBeenLastCalledWith(
    expect.objectContaining({ sessionId: id, active: false })
  );
});
