import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  generate: vi.fn(),
  startSelf: vi.fn(),
  finishSelf: vi.fn(),
  payer: vi.fn(),
  roomProtocol: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@opennextjs/cloudflare', () => ({ getCloudflareContext: vi.fn() }));
vi.mock('@tuturuuu/satellite/auth', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({}));
vi.mock('@tuturuuu/ai/meetings/gemini', () => ({
  meetNotesSchema: { parse: (value: unknown) => value },
}));
vi.mock('./transcript-roster', () => ({
  readTranscriptRoster: async () => new Map(),
}));
vi.mock('./transcription-availability', () => ({
  readMeetTranscriptionAvailability: async () => ({ available: true }),
}));
vi.mock('./transcript-authority', () => ({
  requireMeetTranscriptPayer: mocks.payer,
}));
vi.mock('./transcript-fence', () => ({
  recordMeetTranscriptSession: async () => {},
}));
vi.mock('./usage-limit', () => ({ enforceMeetAiUsage: async () => {} }));
vi.mock('./credit-admission', () => ({ admitMeetCredits: async () => ({}) }));
vi.mock('./artifact-billing', () => ({
  generateBilledMeetArtifact: mocks.generate,
}));
vi.mock('./self-v1-session', () => ({
  roomCaptureProtocol: mocks.roomProtocol,
  startSelfSession: mocks.startSelf,
  finishSelfSession: mocks.finishSelf,
}));
vi.mock('./access', async (original) => ({
  ...(await original<object>()),
  meetAiAccess: mocks.access,
}));

import { MeetAiError } from './access';
import { draftMeetAiNotes } from './draft-notes';
import { changeMeetAi, readMeetAi } from './sessions';

const legacy = '00000000-0000-4000-8000-0000000000a1';
const self = '00000000-0000-4000-8000-0000000000a2';
const params = { params: Promise.resolve({ wsId: 'w', meetingId: 'm' }) };
function chain(result: unknown) {
  const value: Record<string, unknown> = {};
  for (const key of ['select', 'eq', 'is', 'order', 'update', 'insert'])
    value[key] = vi.fn(() => value);
  value.in = vi.fn(() => value);
  value.range = vi.fn().mockResolvedValue(result);
  value.maybeSingle = vi.fn().mockResolvedValue(result);
  value.single = vi.fn().mockResolvedValue(result);
  return value;
}
const post = (body: unknown) =>
  new Request('https://meet.tuturuuu.com/api/meet-ai/w/m', {
    method: 'POST',
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.resetAllMocks();
  process.env.GOOGLE_GENERATIVE_AI_API_KEY = 'test';
});

describe('meeting transcript protocol boundaries', () => {
  it.each([true, false])(
    'projects only reader-visible self speech (host: %s)',
    async (canManage) => {
      const chunks = chain({ data: [], error: null });
      const from = vi
        .fn()
        .mockReturnValueOnce(
          chain({
            data: [
              {
                id: legacy,
                protocol: 'legacy',
                notes: null,
                notes_cost_usd: 0,
                notes_unpriced_attempts: 0,
              },
              {
                id: self,
                protocol: 'self_v1',
                notes: { secret: 'raw' },
                cost_settled_usd: 0.25,
                notes_cost_usd: 0.15,
              },
            ],
            error: null,
          })
        )
        .mockReturnValueOnce(chunks)
        .mockReturnValueOnce({
          select: () => ({
            in: () => ({ eq: async () => ({ count: 1, error: null }) }),
          }),
        });
      const rpc = vi.fn(async (name: string) => ({
        data:
          name === 'list_meet_ai_self_v1_segments'
            ? [
                {
                  chunk_id: 'consented',
                  sequence: 3,
                  start_ms: 1200,
                  end_ms: 2500,
                  account_id: 'speaker',
                  transcript: 'Consented words',
                },
              ]
            : name === 'get_meet_ai_self_v1_notes'
              ? [{ notes_state: 'redacted' }]
              : [],
        error: null,
      }));
      mocks.access.mockResolvedValue({
        db: { from, schema: () => ({ rpc }) },
        meetingId: 'm',
        wsId: 'w',
        user: { id: 'reader' },
        canManage,
      });
      const state = await readMeetAi(new Request('https://x'), params);
      expect(chunks.in).toHaveBeenCalledWith('session_id', [legacy]);
      expect(rpc).toHaveBeenCalledWith('list_meet_ai_self_v1_segments', {
        p_session_id: self,
        p_reader_id: 'reader',
        p_limit: 500,
      });
      expect(rpc).toHaveBeenCalledWith('get_meet_ai_self_v1_notes', {
        p_session_id: self,
        p_reader_id: 'reader',
      });
      expect(rpc).toHaveBeenCalledWith('list_meet_ai_self_v1_coverage', {
        p_session_id: self,
        p_reader_id: 'reader',
      });
      expect(state.sessions.map((session) => session.id)).toEqual([
        legacy,
        self,
      ]);
      expect(state.sessions[1]).toMatchObject({
        notes: null,
        notes_cost_usd: canManage ? 0.15 : null,
      });
      expect(state.chunks).toEqual([
        expect.objectContaining({
          id: 'consented',
          start_seconds: 1.2,
          duration_seconds: 1.3,
          transcript: 'Consented words',
          cost_usd: null,
        }),
      ]);
      expect(state.transcriptionCostUsd).toBe(canManage ? 0.25 : null);
      expect(state.notesCostUsd).toBe(canManage ? 0.15 : null);
      expect(state.unpricedRequests).toBe(canManage ? 1 : null);
      if (!canManage) expect(from).toHaveBeenCalledTimes(2);
    }
  );

  it('does not expose a self session when its read contracts deny the reader', async () => {
    const from = vi.fn().mockReturnValue(
      chain({
        data: [{ id: self, protocol: 'self_v1', notes: { secret: 'raw' } }],
        error: null,
      })
    );
    const rpc = vi.fn().mockResolvedValue({ data: [], error: null });
    mocks.access.mockResolvedValue({
      db: { from, schema: () => ({ rpc }) },
      meetingId: 'm',
      wsId: 'w',
      user: { id: 'denied' },
      canManage: false,
    });
    const state = await readMeetAi(new Request('https://x'), params);
    expect(rpc).toHaveBeenCalled();
    expect(state.sessions).toEqual([]);
    expect(state.chunks).toEqual([]);
  });

  it('refuses live draft notes for a self_v1 session', async () => {
    const from = vi
      .fn()
      .mockReturnValue(
        chain({ data: { id: self, ended_at: null, protocol: 'self_v1' } })
      );
    await expect(
      draftMeetAiNotes({
        db: { from } as never,
        meetingId: 'm',
        wsId: 'w',
        userId: 'host',
        sessionId: self,
        meetingStartedAt: new Date().toISOString(),
        requireAiConsent: async () => {},
      })
    ).rejects.toMatchObject({
      status: 409,
      code: 'MEET_SELF_PROTOCOL_MISMATCH',
    });
    expect(from).toHaveBeenCalledTimes(1);
    expect(mocks.generate).not.toHaveBeenCalled();
  });

  it('routes a self_v1 finish to the per-speaker notes, never the room path', async () => {
    const from = vi.fn().mockReturnValue(
      chain({
        data: { id: self, protocol: 'self_v1', notes_status: 'pending' },
        error: null,
      })
    );
    mocks.access.mockResolvedValue({
      db: { from },
      meetingId: 'm',
      wsId: 'w',
      user: { id: 'host' },
      meetingStartedAt: new Date().toISOString(),
    });
    mocks.finishSelf.mockResolvedValue({ sessionId: self });
    expect(
      await changeMeetAi(post({ action: 'finish', sessionId: self }), params)
    ).toEqual({ sessionId: self });
    expect(mocks.finishSelf).toHaveBeenCalledOnce();
    expect(from).toHaveBeenCalledTimes(1);
    expect(mocks.generate).not.toHaveBeenCalled();
  });

  it('stops legacy capture and refuses notes when availability is denied', async () => {
    const stop = chain({ data: null, error: null });
    const claim = chain({ data: { id: legacy }, error: null });
    const save = chain({ data: { id: legacy }, error: null });
    const from = vi
      .fn()
      .mockReturnValueOnce(
        chain({
          data: { id: legacy, protocol: 'legacy', notes_status: 'pending' },
          error: null,
        })
      )
      .mockReturnValueOnce(stop)
      .mockReturnValueOnce(chain({ data: [], error: null }))
      .mockReturnValueOnce(claim)
      .mockReturnValueOnce(save);
    const refusal = new MeetAiError(
      403,
      'Meet AI is temporarily unavailable',
      'MEET_AI_WORKSPACE_NOT_ENABLED'
    );
    mocks.access.mockResolvedValue({
      db: { from },
      meetingId: 'm',
      wsId: 'w',
      user: { id: 'host' },
      checkAvailability: vi.fn().mockRejectedValue(refusal),
    });

    await expect(
      changeMeetAi(post({ action: 'finish', sessionId: legacy }), params)
    ).rejects.toBe(refusal);
    expect(stop.update).toHaveBeenCalledWith({
      ended_at: expect.any(String),
    });
    expect(from.mock.calls).toEqual([
      ['meet_ai_sessions'],
      ['meet_ai_sessions'],
    ]);
    expect(mocks.generate).not.toHaveBeenCalled();
  });

  it('starts a self_v1 session only through the per-speaker branch', async () => {
    const from = vi.fn();
    mocks.access.mockResolvedValue({
      db: { from },
      meetingId: 'm',
      wsId: 'w',
      user: { id: 'host' },
    });
    mocks.startSelf.mockResolvedValue({ sessionId: self, protocol: 'self_v1' });
    expect(
      await changeMeetAi(post({ action: 'start', protocol: 'self_v1' }), params)
    ).toEqual({ sessionId: self, protocol: 'self_v1' });
    expect(mocks.startSelf).toHaveBeenCalledWith({
      db: { from },
      meetingId: 'm',
      wsId: 'w',
      hostId: 'host',
    });
    expect(from).not.toHaveBeenCalled();
    expect(mocks.payer).not.toHaveBeenCalled();
  });

  it('takes the protocol from the room mode when the host names none', async () => {
    mocks.access.mockResolvedValue({
      db: { from: vi.fn() },
      meetingId: 'm',
      wsId: 'w',
      user: { id: 'host' },
    });
    mocks.roomProtocol.mockResolvedValue('self_v1');
    mocks.startSelf.mockResolvedValue({ sessionId: self, protocol: 'self_v1' });
    expect(await changeMeetAi(post({ action: 'start' }), params)).toEqual({
      sessionId: self,
      protocol: 'self_v1',
    });
    expect(mocks.roomProtocol).toHaveBeenCalledWith('m', 'host');
  });

  it('always names the protocol of a room-capture start', async () => {
    const insert = chain({ data: { id: legacy }, error: null });
    mocks.access.mockResolvedValue({
      db: { from: () => insert },
      meetingId: 'm',
      wsId: 'w',
      user: { id: 'host' },
    });
    mocks.roomProtocol.mockResolvedValue('legacy');
    mocks.payer.mockResolvedValue({ billingWorkspaceId: 'w' });
    expect(await changeMeetAi(post({ action: 'start' }), params)).toEqual({
      sessionId: legacy,
      protocol: 'legacy',
    });
    expect(mocks.startSelf).not.toHaveBeenCalled();
  });
});
