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
  requireMeetTranscriptFence: async () => {},
  recordMeetTranscriptSession: async () => {},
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
      .mockReturnValueOnce(query({ data: { ended_at: null }, error: null }))
      .mockReturnValueOnce(
        query({ data: null, error: { message: 'temporary failure' } })
      )
      .mockReturnValueOnce(query({ data: saved, error: null }));
    const rpc = vi.fn().mockResolvedValue({
      data: { id, created_at: new Date().toISOString() },
      error: null,
    });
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
    expect(from.mock.results[3]?.value.update).toHaveBeenCalledWith(
      expect.objectContaining({ usage: { speaker } })
    );
    expect(from.mock.results[4]?.value.update).toHaveBeenCalledWith(
      expect.objectContaining({ usage: { speaker } })
    );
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
    const writes = outcomes.map((outcome) => {
      const write = query({
        data: outcome === 'missing' ? null : saved,
        error:
          outcome === 'error' ? { message: 'Synthetic storage error' } : null,
      });
      if (outcome === 'throw')
        write.maybeSingle.mockRejectedValue(
          new Error('Synthetic unknown commit')
        );
      return write;
    });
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
    for (const write of writes) from.mockReturnValueOnce(write);
    from.mockReturnValue(cleanup);
    mocks.access.mockResolvedValue({
      db: {
        from,
        rpc: vi.fn().mockResolvedValue({
          data: { id, attempt_id: attemptId },
          error: null,
        }),
      },
      meetingId: id,
      user: { id },
    });
    mocks.generate.mockResolvedValue(payload);
    return { payload, saved, writes, cleanup, attemptId };
  }
  it('recovers a thrown persistence response using the same settled output', async () => {
    const f = persistenceFixture(['throw', 'saved']);
    expect(await transcribeMeetChunk(request(), params)).toMatchObject(f.saved);
    expect(mocks.generate).toHaveBeenCalledTimes(1);
    for (const write of f.writes) {
      expect(write.update).toHaveBeenCalledWith({
        status: 'completed',
        transcript: f.payload.text,
        usage: f.payload.usage,
        cost_usd: f.payload.costUsd,
      });
      expect(write.eq).toHaveBeenCalledWith('id', id);
      expect(write.eq).toHaveBeenCalledWith('attempt_id', f.attemptId);
    }
    expect(f.writes[0]!.update.mock.calls[0]![0]).toBe(
      f.writes[1]!.update.mock.calls[0]![0]
    );
    expect(f.cleanup.update).not.toHaveBeenCalled();
  });
  it('bounds mixed returned and thrown storage failures to three persistence attempts', async () => {
    const f = persistenceFixture(['error', 'throw', 'saved']);
    expect(await transcribeMeetChunk(request(), params)).toMatchObject(f.saved);
    expect(mocks.generate).toHaveBeenCalledTimes(1);
    expect(
      f.writes.every((write) => write.maybeSingle.mock.calls.length === 1)
    ).toBe(true);
  });
  it('treats a missing same-attempt CAS row as conflict without retrying', async () => {
    const f = persistenceFixture(['missing']);
    const response = await meetAiResponse(() =>
      transcribeMeetChunk(request(), params)
    );
    expect(response.status).toBe(409);
    expect(mocks.generate).toHaveBeenCalledTimes(1);
    expect(f.writes[0]!.maybeSingle).toHaveBeenCalledTimes(1);
    expect(f.cleanup.eq).toHaveBeenCalledWith('status', 'processing');
  });
  it('reports exhaustion safely and fences cleanup against an uncertain completed row', async () => {
    const f = persistenceFixture(['throw', 'error', 'throw']);
    let status = 'processing';
    f.writes[0]!.maybeSingle.mockImplementation(async () => {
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
    expect(
      f.writes.every((write) => write.maybeSingle.mock.calls.length === 1)
    ).toBe(true);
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
  const persisted = query({ data: { id, status: 'completed' }, error: null });
  const from = vi
    .fn()
    .mockReturnValueOnce(
      query({ data: { id, created_at: new Date().toISOString() }, error: null })
    )
    .mockReturnValueOnce(query({ data: null, error: null }))
    .mockReturnValueOnce(query({ data: { ended_at: null }, error: null }))
    .mockReturnValue(persisted);
  const rpc = vi.fn().mockResolvedValue({ data: { id }, error: null });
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
  expect(rpc).toHaveBeenCalledOnce();
  expect(mocks.generate).toHaveBeenCalledOnce();
  expect(mocks.generate.mock.calls[0]?.[0].audioSegments).toHaveLength(2);
  expect(persisted.update).toHaveBeenCalledWith(
    expect.objectContaining({
      transcript: 'Alice speaks\nShared audio',
      usage: {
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
    })
  );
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
    .mockReturnValueOnce(query({ data: { ended_at: null }, error: null }))
    .mockReturnValue(query({ data: { id, status: 'completed' }, error: null }));
  const rpc = vi.fn().mockResolvedValue({ data: { id }, error: null });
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
  expect(rpc).toHaveBeenCalledOnce();
  expect(mocks.generate).toHaveBeenCalledOnce();
  expect(mocks.generate.mock.calls[0]?.[0].audioSegments).toHaveLength(
    clipCount
  );
});
