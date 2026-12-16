import { beforeEach, expect, it, vi } from 'vitest';
import { encodeMeetWav } from '../audio';

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  credits: vi.fn(),
  enforce: vi.fn(),
  fence: vi.fn(),
  generate: vi.fn(),
  publish: vi.fn(async () => 'missing' as const),
}));
vi.mock('server-only', () => ({}));
// Entitlement and payer are covered by transcript-authority tests.
vi.mock('./transcript-authority', () => ({
  requireMeetTranscriptPayer: async () => ({
    payer: 'account',
    billingWorkspaceId: '00000000-0000-4000-8000-0000000000bb',
  }),
}));
vi.mock('./transcript-fence', () => ({
  requireMeetTranscriptFence: mocks.fence,
  recordMeetTranscriptSession: async () => {},
}));
vi.mock('./room-consent-revision', () => ({
  MEET_ROOM_COMMIT_WINDOW_MS: 10_000,
  publishMeetRoomConsentRevision: mocks.publish,
  roomConsentRpcMissing: (error: { code?: string } | null) =>
    error?.code === '42883' || error?.code === 'PGRST202',
}));
vi.mock('@opennextjs/cloudflare', () => ({ getCloudflareContext: vi.fn() }));
vi.mock('@tuturuuu/satellite/auth', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({}));
vi.mock('./credit-admission', () => ({ admitMeetCredits: mocks.credits }));
vi.mock('./artifact-billing', () => ({
  generateBilledMeetArtifact: mocks.generate,
}));
vi.mock('./transcript-speaker', () => ({
  resolveTranscriptSpeaker: async () => null,
}));
vi.mock('./usage-limit', () => ({ enforceMeetAiUsage: mocks.enforce }));
vi.mock('./access', async (original) => ({
  ...(await original<object>()),
  meetAiAccess: mocks.access,
}));

import { MeetAiError, meetAiResponse } from './access';
import { transcribeMeetChunk } from './chunks';

const id = '00000000-0000-4000-8000-000000000001';
const host = '00000000-0000-4000-8000-0000000000aa';
const guest = '00000000-0000-4000-8000-0000000000cc';
const params = { params: Promise.resolve({ wsId: id, meetingId: id }) };

function chain(result: unknown) {
  const value: Record<string, unknown> = {};
  for (const key of ['select', 'update', 'eq', 'in', 'order', 'range'])
    value[key] = vi.fn(() => value);
  value.maybeSingle = vi.fn().mockResolvedValue(result);
  return value;
}

function setup(endedAt: string | null = null) {
  const from = vi.fn();
  from.mockReturnValueOnce(
    chain({
      data: { id, created_at: new Date().toISOString(), ended_at: endedAt },
      error: null,
    })
  );
  from.mockReturnValueOnce(chain({ data: null, error: null }));
  const rpc = vi.fn();
  mocks.access.mockResolvedValue({
    db: { from, rpc },
    meetingId: id,
    wsId: id,
    user: { id: host },
    canManage: true,
  });
  return { from, rpc };
}

function batchRequest() {
  const body = new FormData();
  body.set('id', id);
  body.set('sessionId', id);
  body.set('sequence', '0');
  body.set('captureRevision', '0');
  body.set('startSeconds', '0');
  const wav = encodeMeetWav(new Float32Array(16000 * 2));
  body.set('audio_0', wav, 'source-0.wav');
  body.set('audio_1', wav, 'source-1.wav');
  body.set(
    'sources',
    JSON.stringify([
      { speakerAccountId: host, sourceKind: 'microphone', startSeconds: 0 },
      { speakerAccountId: guest, sourceKind: 'microphone', startSeconds: 0 },
    ])
  );
  return new Request('https://meet.tuturuuu.com/api/meet-ai/test', {
    method: 'POST',
    body,
    headers: { 'X-Meet-Audio-Batch': '1' },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.publish.mockResolvedValue('missing');
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'test-only');
});

it('refuses Stop-then-speech at ingress with zero provider calls or chunk writes', async () => {
  const { from, rpc } = setup(new Date().toISOString());
  const response = await meetAiResponse(() =>
    transcribeMeetChunk(batchRequest(), params)
  );
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({
    code: 'MEET_TRANSCRIPT_NOT_ACTIVE',
  });
  expect(from.mock.calls).toEqual([['meet_ai_sessions']]);
  expect(rpc).not.toHaveBeenCalled();
  expect(mocks.generate).not.toHaveBeenCalled();
});

it('drops a reserved chunk if Stop commits immediately before provider dispatch', async () => {
  const { from, rpc } = setup();
  const provider = vi.fn();
  mocks.fence.mockResolvedValue(1);
  rpc.mockResolvedValue({ data: { id, attempt_id: id }, error: null });
  let endedAt: string | null = null;
  from.mockImplementation((table: string) =>
    chain({
      data: table === 'meet_ai_sessions' ? { ended_at: endedAt } : null,
      error: null,
    })
  );
  mocks.generate.mockImplementation(
    async (_input, _actor, _admission, hooks) => {
      endedAt = new Date().toISOString();
      await hooks.beforeProvider();
      provider();
      return { transcripts: ['first', 'second'], usage: {} };
    }
  );
  const response = await meetAiResponse(() =>
    transcribeMeetChunk(batchRequest(), params)
  );
  expect(provider).not.toHaveBeenCalled();
  expect(response.status).toBe(409);
});

it('refuses a chunk without everyone’s Allow before any limiter, credit, row or provider work', async () => {
  const { rpc } = setup();
  mocks.fence.mockRejectedValue(
    new MeetAiError(409, 'consent', 'MEET_TRANSCRIPT_CONSENT_REQUIRED')
  );
  const response = await meetAiResponse(() =>
    transcribeMeetChunk(batchRequest(), params)
  );
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({
    code: 'MEET_TRANSCRIPT_CONSENT_REQUIRED',
  });
  expect(mocks.fence).toHaveBeenCalledWith({
    meetingId: id,
    actorId: host,
    sessionId: id,
    captureRevision: 0,
    sourceAccountIds: [host, guest],
  });
  expect(mocks.enforce).not.toHaveBeenCalled();
  expect(mocks.credits).not.toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalled();
  expect(mocks.generate).not.toHaveBeenCalled();
});

it('checks the fence before the limiter on an allowed chunk', async () => {
  setup();
  const order: string[] = [];
  mocks.fence.mockImplementation(async () => void order.push('fence'));
  mocks.enforce.mockImplementation(async () => {
    order.push('limit');
    throw new MeetAiError(429, 'limited');
  });
  await meetAiResponse(() => transcribeMeetChunk(batchRequest(), params));
  expect(order).toEqual(['fence', 'limit']);
});

it('refuses dispatch when consent is withdrawn after admission and reservation', async () => {
  const { from, rpc } = setup();
  const provider = vi.fn();
  const refusal = new MeetAiError(
    409,
    'consent',
    'MEET_TRANSCRIPT_CONSENT_REQUIRED'
  );
  mocks.fence.mockResolvedValueOnce(undefined).mockRejectedValueOnce(refusal);
  rpc.mockResolvedValue({ data: { id, attempt_id: id }, error: null });
  from.mockReturnValueOnce(
    chain({ data: { id, ended_at: null }, error: null })
  );
  from.mockReturnValueOnce(chain({ data: { id }, error: null }));
  mocks.generate.mockImplementation(
    async (_input, _actor, _admission, hooks) => {
      await hooks.beforeProvider();
      provider();
    }
  );
  const response = await meetAiResponse(() =>
    transcribeMeetChunk(batchRequest(), params)
  );
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({
    code: 'MEET_TRANSCRIPT_CONSENT_REQUIRED',
  });
  expect(mocks.fence).toHaveBeenCalledTimes(2);
  expect(rpc).toHaveBeenCalledWith('reserve_meet_ai_chunk', expect.anything());
  expect(provider).not.toHaveBeenCalled();
});

it.each([false, true])(
  'requires consent at persistence after the provider settles (retry: %s)',
  async (retry) => {
    const { from, rpc } = setup();
    const refusal = new MeetAiError(
      409,
      'consent',
      'MEET_TRANSCRIPT_CONSENT_REQUIRED'
    );
    const failure = chain({ data: null, error: null });
    mocks.publish.mockResolvedValue('noted');
    mocks.fence
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined);
    if (retry) mocks.fence.mockResolvedValueOnce(undefined);
    mocks.fence.mockRejectedValue(refusal);
    rpc.mockResolvedValueOnce({ data: { id, attempt_id: id }, error: null });
    if (retry)
      rpc.mockResolvedValueOnce({ data: null, error: { code: '08006' } });
    from.mockReturnValueOnce(chain({ data: { ended_at: null }, error: null }));
    from.mockReturnValueOnce(chain({ data: { ended_at: null }, error: null }));
    from.mockReturnValueOnce(failure);
    mocks.generate.mockImplementation(
      async (_input, _actor, _admission, hooks) => {
        await hooks.beforeProvider();
        return { transcripts: ['test first', 'test second'], usage: {} };
      }
    );

    const response = await meetAiResponse(() =>
      transcribeMeetChunk(batchRequest(), params)
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      code: 'MEET_TRANSCRIPT_CONSENT_REQUIRED',
    });
    expect(mocks.generate).toHaveBeenCalledOnce();
    expect(mocks.fence).toHaveBeenCalledTimes(retry ? 4 : 3);
    expect(
      rpc.mock.calls.filter(
        ([name]) => name === 'complete_meet_ai_legacy_chunk'
      )
    ).toHaveLength(retry ? 1 : 0);
    expect(failure.update).toHaveBeenCalledExactlyOnceWith({
      status: 'failed',
    });
  }
);

it('discards provider output when the locked completion revision is stale', async () => {
  const { from, rpc } = setup();
  mocks.fence.mockResolvedValue(4);
  mocks.publish.mockResolvedValue('noted');
  rpc
    .mockResolvedValueOnce({ data: { id, attempt_id: id }, error: null })
    .mockResolvedValueOnce({
      data: null,
      error: { code: '55000', message: 'revision' },
    });
  from.mockReturnValueOnce(chain({ data: { ended_at: null }, error: null }));
  from.mockReturnValueOnce(chain({ data: { ended_at: null }, error: null }));
  const failure = chain({ data: null, error: null });
  from.mockReturnValueOnce(failure);
  mocks.generate.mockImplementation(
    async (_input, _actor, _admission, hooks) => {
      await hooks.beforeProvider();
      return { transcripts: ['kept', 'out'], usage: {} };
    }
  );

  const response = await meetAiResponse(() =>
    transcribeMeetChunk(batchRequest(), params)
  );
  expect(response.status).toBe(409);
  expect(rpc).toHaveBeenCalledWith(
    'complete_meet_ai_legacy_chunk',
    expect.objectContaining({
      p_consent_revision: 4,
      p_transcript: 'kept\nout',
      p_commit_by: expect.any(String),
    })
  );
  expect(failure.update).toHaveBeenCalledExactlyOnceWith({ status: 'failed' });
});

it.each([
  ['the revision note is missing', 'missing', null],
  ['the fenced completion is missing', 'noted', { code: 'PGRST202' }],
] as const)(
  'discards provider output without a direct write when %s',
  async (_case, published, completionError) => {
    const { from, rpc } = setup();
    mocks.fence.mockResolvedValue(4);
    mocks.publish.mockResolvedValue(published);
    rpc.mockResolvedValueOnce({ data: { id, attempt_id: id }, error: null });
    if (completionError)
      rpc.mockResolvedValueOnce({ data: null, error: completionError });
    from.mockReturnValueOnce(chain({ data: { ended_at: null }, error: null }));
    from.mockReturnValueOnce(chain({ data: { ended_at: null }, error: null }));
    const failure = chain({ data: null, error: null });
    from.mockReturnValueOnce(failure);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.generate.mockImplementation(
      async (_input, _actor, _admission, hooks) => {
        await hooks.beforeProvider();
        return { transcripts: ['kept', 'out'], usage: {} };
      }
    );

    const response = await meetAiResponse(() =>
      transcribeMeetChunk(batchRequest(), params)
    );
    expect(response.status).toBe(503);
    expect(warn).toHaveBeenCalledWith(
      '[meet-ai] fenced room completion is unavailable'
    );
    // The only chunk write is the failure mark; no transcript is stored.
    expect(failure.update).toHaveBeenCalledExactlyOnceWith({
      status: 'failed',
    });
    expect(from.mock.calls.map(([table]) => table)).toEqual([
      'meet_ai_sessions',
      'meet_ai_chunks',
      'meet_ai_sessions',
      'meet_ai_sessions',
      'meet_ai_chunks',
    ]);
    expect(
      rpc.mock.calls.filter(
        ([name]) => name === 'complete_meet_ai_legacy_chunk'
      )
    ).toHaveLength(completionError ? 1 : 0);
  }
);

it('gives the fenced completion a deadline counted from before its last room read', async () => {
  const { from, rpc } = setup();
  const readAt = Date.parse('2026-12-04T00:00:00.000Z');
  let reads = 0;
  mocks.fence.mockImplementation(async () => {
    // The persistence-time read is the third room read.
    if (++reads === 3) vi.setSystemTime(readAt + 4_000);
    return 4;
  });
  mocks.publish.mockResolvedValue('noted');
  rpc
    .mockResolvedValueOnce({ data: { id, attempt_id: id }, error: null })
    .mockResolvedValueOnce({ data: { id, status: 'completed' }, error: null });
  from.mockReturnValueOnce(chain({ data: { ended_at: null }, error: null }));
  from.mockReturnValueOnce(chain({ data: { ended_at: null }, error: null }));
  mocks.generate.mockImplementation(
    async (_input, _actor, _admission, hooks) => {
      await hooks.beforeProvider();
      vi.setSystemTime(readAt);
      return { transcripts: ['kept', 'out'], usage: {} };
    }
  );
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    await meetAiResponse(() => transcribeMeetChunk(batchRequest(), params));
  } finally {
    vi.useRealTimers();
  }
  expect(rpc).toHaveBeenCalledWith(
    'complete_meet_ai_legacy_chunk',
    expect.objectContaining({
      p_commit_by: new Date(readAt + 10_000).toISOString(),
    })
  );
});
