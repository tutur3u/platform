import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeMeetWav } from '../audio';

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  generate: vi.fn(),
  speaker: vi.fn(),
}));
vi.mock('./transcript-speaker', () => ({
  resolveTranscriptSpeaker: mocks.speaker,
}));
vi.mock('server-only', () => ({}));
// Entitlement and payer are covered by transcript-authority tests.
vi.mock('./transcript-authority', () => ({
  requireMeetTranscriptPayer: async () => ({
    payer: 'account',
    billingWorkspaceId: '00000000-0000-4000-8000-0000000000bb',
  }),
}));
// The consent fence is covered by transcript-fence and chunks-fence tests.
vi.mock('./transcript-fence', () => ({
  requireMeetTranscriptFence: async () => 0,
  recordMeetTranscriptSession: async () => {},
}));
// The revision note is covered by transcript-fence tests; completion here
// always goes through the fenced function.
vi.mock('./room-consent-revision', () => ({
  MEET_ROOM_COMMIT_WINDOW_MS: 10_000,
  publishMeetRoomConsentRevision: async () => 'noted' as const,
  roomConsentRpcMissing: (error: { code?: string } | null) =>
    error?.code === '42883' || error?.code === 'PGRST202',
}));
// Limiter behavior is covered by usage-limit and chunks-limit tests.
vi.mock('./usage-limit', () => ({ enforceMeetAiUsage: async () => {} }));
// Authorization is covered separately; avoid loading built auth packages here.
vi.mock('@tuturuuu/satellite/auth', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({}));
vi.mock('./artifact-billing', () => ({
  generateBilledMeetArtifact: mocks.generate,
}));
// Credit admission ordering is covered in chunks-credit-admission.test.ts.
vi.mock('./credit-admission', () => ({ admitMeetCredits: async () => ({}) }));
vi.mock('@tuturuuu/ai/meetings/gemini', () => ({}));
vi.mock('./ai-data-consent', () => ({
  meetTranscriptAiConsent: () => async () => {},
}));
vi.mock('./access', async (original) => ({
  ...(await original<object>()),
  meetAiAccess: mocks.access,
}));

import { POST } from '../../../routes/api/meet-ai/[wsId]/[meetingId]/chunks/route';
import { meetAiResponse } from './access';
import { transcribeMeetChunk } from './chunks';

const id = '00000000-0000-4000-8000-000000000001';
const params = { params: Promise.resolve({ wsId: id, meetingId: id }) };
function query(result: unknown) {
  const value = {
    select: vi.fn(),
    update: vi.fn(),
    eq: vi.fn(),
    maybeSingle: vi.fn().mockResolvedValue(result),
    single: vi.fn().mockResolvedValue(result),
  };
  value.select.mockReturnValue(value);
  value.update.mockReturnValue(value);
  value.eq.mockReturnValue(value);
  return value;
}
/** Answers the reservation, then each fenced completion in order. */
function rpcWith(
  reservation: unknown,
  completions: Array<{ data: unknown; error: unknown } | Error> = []
) {
  const queue = [...completions];
  return vi.fn(async (name: string) => {
    if (name !== 'complete_meet_ai_legacy_chunk')
      return { data: reservation, error: null };
    const next = queue.shift() ?? { data: null, error: null };
    if (next instanceof Error) throw next;
    return next;
  });
}
const completions = (rpc: ReturnType<typeof rpcWith>) =>
  rpc.mock.calls
    .filter(([name]) => name === 'complete_meet_ai_legacy_chunk')
    .map((call) => (call as unknown[])[1] as Record<string, unknown>);
function request(audio = encodeMeetWav(new Float32Array(16000))) {
  const body = new FormData();
  body.set('id', id);
  body.set('sessionId', id);
  body.set('sequence', '0');
  body.set('captureRevision', '0');
  body.set('startSeconds', '0');
  body.set('speakerAccountId', '00000000-0000-4000-8000-0000000000aa');
  body.set('sourceKind', 'microphone');
  body.set('audio', audio, 'chunk.wav');
  return new Request('https://meet.tuturuuu.com/api/meet-ai/test', {
    method: 'POST',
    body,
  });
}
describe('Meet chunk idempotency', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.speaker.mockResolvedValue(null);
  });
  afterEach(() => vi.restoreAllMocks());
  it('rejects malformed audio before touching transcript storage', async () => {
    const from = vi.fn();
    mocks.access.mockResolvedValue({
      db: { from },
      meetingId: id,
      user: { id },
    });
    expect(
      (
        await meetAiResponse(() =>
          transcribeMeetChunk(request(new Blob(['invalid'])), params)
        )
      ).status
    ).toBe(400);
    expect(from).not.toHaveBeenCalled();
    expect(mocks.generate).not.toHaveBeenCalled();
  });
  it('returns a completed duplicate without another provider charge', async () => {
    const existing = { id, status: 'completed', transcript: 'Already saved' };
    const from = vi
      .fn()
      .mockReturnValueOnce(query({ data: { id }, error: null }))
      .mockReturnValueOnce(query({ data: existing, error: null }));
    mocks.access.mockResolvedValue({
      db: { from },
      meetingId: id,
      user: { id },
    });
    expect(await transcribeMeetChunk(request(), params)).toMatchObject(
      existing
    );
    expect(mocks.generate).not.toHaveBeenCalled();
  });
  it('projects a completed erased duplicate without leaking stored usage or fallback', async () => {
    const existing = {
      id,
      status: 'completed',
      transcript: 'ERASED fallback',
      usage: { erased: true, privateName: 'ERASED name' },
    };
    const from = vi
      .fn()
      .mockReturnValueOnce(query({ data: { id }, error: null }))
      .mockReturnValueOnce(query({ data: existing, error: null }));
    mocks.access.mockResolvedValue({
      db: { from },
      meetingId: id,
      user: { id },
    });
    const output = await transcribeMeetChunk(request(), params);
    expect(output).toMatchObject({
      transcript: '',
      erased: true,
      speaker: null,
    });
    expect(JSON.stringify(output)).not.toContain('ERASED');
    expect(mocks.generate).not.toHaveBeenCalled();
  });
  it('projects an erased duplicate completed during the reservation race', async () => {
    const duplicate = {
      id,
      status: 'completed',
      attempts: 1,
      transcript: 'ERASED fallback',
      usage: { erased: true, privateName: 'ERASED name' },
    };
    const from = vi
      .fn()
      .mockReturnValueOnce(
        query({
          data: { id, created_at: new Date().toISOString() },
          error: null,
        })
      )
      .mockReturnValueOnce(query({ data: null, error: null }))
      .mockReturnValueOnce(query({ data: duplicate, error: null }));
    const rpc = vi.fn().mockResolvedValue({ data: null, error: null });
    mocks.access.mockResolvedValue({
      db: { from, rpc },
      meetingId: id,
      wsId: id,
      user: { id },
    });
    const output = await transcribeMeetChunk(request(), params);
    expect(rpc).toHaveBeenCalledOnce();
    expect(output).toMatchObject({
      transcript: '',
      erased: true,
      speaker: null,
    });
    expect(JSON.stringify(output)).not.toContain('ERASED');
    expect(output).not.toHaveProperty('usage');
    expect(mocks.generate).not.toHaveBeenCalled();
  });
  it('retries transcript persistence without repeating a paid Gemini call', async () => {
    const saved = { id, status: 'completed', transcript: 'Saved after retry' };
    const speaker = { accountId: id, displayName: 'Alice', kind: 'microphone' };
    mocks.speaker.mockResolvedValue(speaker);
    const from = vi
      .fn()
      .mockReturnValueOnce(
        query({
          data: { id, created_at: new Date().toISOString() },
          error: null,
        })
      )
      .mockReturnValueOnce(query({ data: null, error: null }))
      .mockReturnValueOnce(query({ data: { ended_at: null }, error: null }));
    const rpc = rpcWith(
      { id, attempt_id: id, created_at: new Date().toISOString() },
      [
        { data: null, error: { message: 'temporary failure' } },
        { data: saved, error: null },
      ]
    );
    mocks.access.mockResolvedValue({
      db: { from, rpc },
      meetingId: id,
      user: { id },
    });
    mocks.generate.mockResolvedValue({
      text: saved.transcript,
      usage: {},
      costUsd: 0.001,
    });
    expect(await transcribeMeetChunk(request(), params)).toMatchObject(saved);
    expect(mocks.generate).toHaveBeenCalledTimes(1);
    expect(completions(rpc)).toHaveLength(2);
    for (const args of completions(rpc))
      expect(args).toMatchObject({
        p_usage: { speaker },
        p_consent_revision: 0,
        p_commit_by: expect.any(String),
      });
  });
  function persistenceFixture(
    outcomes: Array<'throw' | 'error' | 'missing' | 'saved'>
  ) {
    const payload = {
      text: 'Synthetic saved speech',
      usage: { tokens: 7 },
      costUsd: 0.001,
    };
    const attemptId = 'synthetic-attempt';
    const saved = { id, status: 'completed', transcript: payload.text };
    const outcomesFor = outcomes.map((outcome) =>
      outcome === 'throw'
        ? new Error('Synthetic unknown commit')
        : {
            data: outcome === 'missing' ? null : saved,
            error:
              outcome === 'error'
                ? { message: 'Synthetic storage error' }
                : null,
          }
    );
    const rpc = rpcWith({ id, attempt_id: attemptId }, outcomesFor);
    const cleanup = query({ data: null, error: null });
    const from = vi
      .fn()
      .mockReturnValueOnce(
        query({
          data: { id, created_at: new Date().toISOString() },
          error: null,
        })
      )
      .mockReturnValueOnce(query({ data: null, error: null }))
      .mockReturnValueOnce(query({ data: { ended_at: null }, error: null }));
    from.mockReturnValue(cleanup);
    mocks.access.mockResolvedValue({
      db: { from, rpc },
      meetingId: id,
      user: { id },
    });
    mocks.generate.mockResolvedValue(payload);
    return { payload, saved, rpc, cleanup, attemptId };
  }
  it('recovers a thrown persistence response using the same settled output', async () => {
    const f = persistenceFixture(['throw', 'saved']);
    expect(await transcribeMeetChunk(request(), params)).toMatchObject(f.saved);
    expect(mocks.generate).toHaveBeenCalledTimes(1);
    const calls = completions(f.rpc);
    expect(calls).toHaveLength(2);
    for (const args of calls)
      expect(args).toEqual({
        p_id: id,
        p_attempt_id: f.attemptId,
        p_transcript: f.payload.text,
        p_usage: f.payload.usage,
        p_cost_usd: f.payload.costUsd,
        p_consent_revision: 0,
        p_commit_by: expect.any(String),
      });
    expect(f.cleanup.update).not.toHaveBeenCalled();
  });
  it('bounds mixed returned and thrown storage failures to three persistence attempts', async () => {
    const f = persistenceFixture(['error', 'throw', 'saved']);
    expect(await transcribeMeetChunk(request(), params)).toMatchObject(f.saved);
    expect(mocks.generate).toHaveBeenCalledTimes(1);
    expect(completions(f.rpc)).toHaveLength(3);
  });
  it('treats a missing same-attempt CAS row as conflict without retrying', async () => {
    const f = persistenceFixture(['missing']);
    const response = await meetAiResponse(() =>
      transcribeMeetChunk(request(), params)
    );
    expect(response.status).toBe(409);
    expect(mocks.generate).toHaveBeenCalledTimes(1);
    expect(completions(f.rpc)).toHaveLength(1);
    expect(f.cleanup.eq).toHaveBeenCalledWith('status', 'processing');
  });
  it('reports exhaustion safely and fences cleanup against an uncertain completed row', async () => {
    const f = persistenceFixture(['throw', 'error', 'throw']);
    let status = 'processing';
    const answer = f.rpc.getMockImplementation()!;
    f.rpc.mockImplementationOnce(answer).mockImplementationOnce(async () => {
      status = 'completed'; // Commit happened before the response was lost.
      throw new Error('Synthetic unknown commit');
    });
    const predicates: Record<string, unknown> = {};
    f.cleanup.eq.mockImplementation((key: string, value: unknown) => {
      predicates[key] = value;
      return f.cleanup;
    });
    Object.assign(f.cleanup, {
      then: (resolve: (value: unknown) => void) => {
        if (predicates.status === status) status = 'failed';
        resolve({ data: null, error: null });
      },
    });
    const response = await meetAiResponse(() =>
      transcribeMeetChunk(request(), params)
    );
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      error: 'Could not save transcript',
    });
    expect(status).toBe('completed');
    expect(predicates).toEqual({
      id,
      status: 'processing',
      attempt_id: f.attemptId,
    });
    expect(mocks.generate).toHaveBeenCalledTimes(1);
    expect(completions(f.rpc)).toHaveLength(3);
  });
  it.each([
    { ended: true, elapsed: 0, lookupError: false, status: 409 },
    { ended: false, elapsed: 31_000, lookupError: false, status: 409 },
    { ended: false, elapsed: 0, lookupError: true, status: 500 },
  ])(
    'rejects invalid provider handoffs: %j',
    async ({ ended, elapsed, lookupError, status }) => {
      vi.spyOn(performance, 'now')
        .mockReturnValueOnce(0)
        .mockReturnValue(elapsed);
      const from = vi
        .fn()
        .mockReturnValueOnce(
          query({
            data: { id, created_at: new Date().toISOString() },
            error: null,
          })
        )
        .mockReturnValueOnce(query({ data: null, error: null }))
        .mockReturnValueOnce(
          query({
            data: { ended_at: ended ? new Date().toISOString() : null },
            error: lookupError ? { message: 'unavailable' } : null,
          })
        )
        .mockReturnValue(query({ data: null, error: null }));
      const rpc = vi.fn().mockResolvedValue({
        data: {
          id,
          created_at: new Date().toISOString(),
        },
        error: null,
      });
      mocks.access.mockResolvedValue({
        db: { from, rpc },
        meetingId: id,
        user: { id },
      });
      expect(
        (await meetAiResponse(() => transcribeMeetChunk(request(), params)))
          .status
      ).toBe(status);
      expect(mocks.generate).not.toHaveBeenCalled();
    }
  );
  it.each([null, { id: null }])(
    'does not call Gemini when an atomic reservation loses a race (%j)',
    async (reservation) => {
      const existing = { id, status: 'processing' };
      const from = vi
        .fn()
        .mockReturnValueOnce(
          query({
            data: { id, created_at: new Date().toISOString() },
            error: null,
          })
        )
        .mockReturnValueOnce(query({ data: null, error: null }))
        .mockReturnValueOnce(query({ data: existing, error: null }));
      const rpc = vi.fn().mockResolvedValue({ data: reservation, error: null });
      mocks.access.mockResolvedValue({
        db: { from, rpc },
        meetingId: id,
        user: { id },
      });
      expect(await transcribeMeetChunk(request(), params)).toMatchObject(
        existing
      );
      expect(mocks.generate).not.toHaveBeenCalled();
    }
  );
});

it('reserves and charges once for a multi-source upload while persisting verified per-source text', async () => {
  vi.resetAllMocks();
  const speakers = [
    { accountId: id, displayName: 'Alice', kind: 'microphone' },
    null,
  ];
  mocks.speaker
    .mockResolvedValueOnce(speakers[0])
    .mockResolvedValueOnce(speakers[1]);
  const from = vi
    .fn()
    .mockReturnValueOnce(
      query({ data: { id, created_at: new Date().toISOString() }, error: null })
    )
    .mockReturnValueOnce(query({ data: null, error: null }))
    .mockReturnValueOnce(query({ data: { ended_at: null }, error: null }));
  const rpc = rpcWith({ id, attempt_id: id }, [
    { data: { id, status: 'completed' }, error: null },
  ]);
  mocks.access.mockResolvedValue({
    db: { from, rpc },
    meetingId: id,
    user: { id },
  });
  mocks.generate.mockResolvedValue({
    text: '',
    transcripts: ['Alice speaks', 'Shared audio'],
    usage: { inputTokens: 10 },
    costUsd: 0.001,
  });
  const body = new FormData();
  for (const [key, value] of Object.entries({
    id,
    sessionId: id,
    sequence: '0',
    captureRevision: '0',
    startSeconds: '0',
  }))
    body.set(key, value);
  body.set(
    'sources',
    JSON.stringify([
      { speakerAccountId: id, sourceKind: 'microphone', startSeconds: 0 },
      { speakerAccountId: id, sourceKind: 'shared_audio', startSeconds: 3 },
    ])
  );
  body.set('audio_0', encodeMeetWav(new Float32Array(160000)));
  body.set('audio_1', encodeMeetWav(new Float32Array(160000)));
  await transcribeMeetChunk(
    new Request('https://meet.tuturuuu.com/api/meet-ai/test', {
      method: 'POST',
      headers: { 'X-Meet-Audio-Batch': '1' },
      body,
    }),
    params
  );
  expect(rpc).toHaveBeenCalledWith('reserve_meet_ai_chunk', expect.anything());
  expect(mocks.generate).toHaveBeenCalledOnce();
  expect(mocks.generate.mock.calls[0]?.[0].audioSegments).toHaveLength(2);
  expect(completions(rpc)).toEqual([
    expect.objectContaining({
      p_transcript: 'Alice speaks\nShared audio',
      p_usage: {
        inputTokens: 10,
        segments: [
          {
            speaker: speakers[0],
            kind: 'microphone',
            startSeconds: 0,
            transcript: 'Alice speaks',
          },
          {
            speaker: null,
            kind: 'shared_audio',
            startSeconds: 3,
            transcript: 'Shared audio',
          },
        ],
      },
    }),
  ]);
});

it('accepts a multipart batch over 2 MiB at the audio chunk route', async () => {
  vi.resetAllMocks();
  mocks.speaker.mockResolvedValue(null);
  const clipCount = 7;
  const from = vi
    .fn()
    .mockReturnValueOnce(
      query({ data: { id, created_at: new Date().toISOString() }, error: null })
    )
    .mockReturnValueOnce(query({ data: null, error: null }))
    .mockReturnValueOnce(query({ data: { ended_at: null }, error: null }));
  const rpc = rpcWith({ id, attempt_id: id }, [
    { data: { id, status: 'completed' }, error: null },
  ]);
  mocks.access.mockResolvedValue({
    db: { from, rpc },
    meetingId: id,
    user: { id },
  });
  mocks.generate.mockResolvedValue({
    transcripts: Array.from({ length: clipCount }, () => 'Speech'),
    usage: { inputTokens: 10 },
    costUsd: 0.001,
  });

  const body = new FormData();
  body.set('id', id);
  body.set('sessionId', id);
  body.set('sequence', '0');
  body.set('captureRevision', '0');
  body.set('startSeconds', '0');
  body.set(
    'sources',
    JSON.stringify(
      Array.from({ length: clipCount }, () => ({
        speakerAccountId: id,
        sourceKind: 'microphone',
        startSeconds: 0,
      }))
    )
  );
  const wav = encodeMeetWav(new Float32Array(150_000));
  for (let index = 0; index < clipCount; index++) {
    body.set(`audio_${index}`, wav, 'clip.wav');
  }
  const request = new Request(
    `https://tuturuuu.com/meet/api/meet-ai/${id}/${id}/chunks?audioBatch=1`,
    { method: 'POST', body }
  );
  const size = (await request.clone().arrayBuffer()).byteLength;
  expect(size).toBeGreaterThan(2 * 1024 * 1024);
  request.headers.set('content-length', String(size));

  const response = await POST(request, params);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ id, status: 'completed' });
  expect(completions(rpc)).toHaveLength(1);
  expect(mocks.generate).toHaveBeenCalledOnce();
  expect(mocks.generate.mock.calls[0]?.[0].audioSegments).toHaveLength(
    clipCount
  );
});
