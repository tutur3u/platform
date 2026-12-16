import { beforeEach, describe, expect, it, vi } from 'vitest';

// Real meetAiAccess and transcribeMeetChunk; only the outer services are doubles.
const mocks = vi.hoisted(() => ({
  cloudflare: vi.fn(),
  user: vi.fn(),
  from: vi.fn(),
  admin: vi.fn(),
  resolve: vi.fn(),
  membership: vi.fn(),
  credits: vi.fn(),
  generate: vi.fn(),
  speaker: vi.fn(),
  write: vi.fn(),
  stopCapture: vi.fn(),
  attestation: vi.fn(),
}));
vi.mock('server-only', () => ({}));
// Limiter behavior is covered by usage-limit and chunks-limit tests.
vi.mock('./usage-limit', () => ({ enforceMeetAiUsage: async () => {} }));
vi.mock('@opennextjs/cloudflare', () => ({
  getCloudflareContext: mocks.cloudflare,
}));
vi.mock('@tuturuuu/meet-core/parley/repository', () => ({
  isParleySession: async () => false,
}));
vi.mock('../../../scenario/session', () => ({
  getScenarioSessionMode: async () => null,
}));
vi.mock('./room-access', () => ({ canReadSharedMeetingNotes: vi.fn() }));
vi.mock('../../call/lib/call-access', () => ({
  getMeetCallAccess: async () => ({ user: { id: 'actor' } }),
}));
vi.mock('../../call/server/room-service', () => ({
  callRoomService: async () => ({}),
}));
vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: mocks.user,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.admin,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  resolveWorkspaceIdForPrincipal: mocks.resolve,
  verifyWorkspaceMembershipType: mocks.membership,
}));
vi.mock('./credit-admission', () => ({ admitMeetCredits: mocks.credits }));
vi.mock('./artifact-billing', () => ({
  generateBilledMeetArtifact: mocks.generate,
}));
vi.mock('./transcript-speaker', () => ({
  resolveTranscriptSpeaker: mocks.speaker,
}));
vi.mock('@tuturuuu/ai/meetings/gemini', () => ({}));

vi.mock('../../live-assistant/server/mira-attestation', () => ({
  readMiraAdultAttestation: mocks.attestation,
  readMiraWorkspaceOwnerId: async () => 'actor',
}));

import { meetAiResponse } from './access';
import { transcribeMeetChunk } from './chunks';
import { changeMeetAi } from './sessions';

const meetingId = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-0000000000aa';
const workspaceId = '00000000-0000-4000-8000-0000000000bb';
const endedAt = '2026-12-01T00:00:00Z';
const params = (wsId: string) => ({
  params: Promise.resolve({ wsId, meetingId }),
});
const upload = () => {
  const body = new FormData();
  body.set('sessionId', meetingId);
  body.set('id', meetingId);
  body.set('sequence', '0');
  body.set('captureRevision', '0');
  body.set('startSeconds', '0');
  body.set('speakerAccountId', '00000000-0000-4000-8000-0000000000aa');
  body.set('sourceKind', 'microphone');
  body.set('audio', new Blob([new Uint8Array(64)], { type: 'audio/wav' }));
  return new Request(
    `https://meet.tuturuuu.com/api/meet-ai/x/${meetingId}/chunks`,
    {
      method: 'POST',
      headers: { origin: 'https://meet.tuturuuu.com' },
      body,
    }
  );
};
const bind = (enabled = true) =>
  mocks.cloudflare.mockResolvedValue({
    env: {
      MEET_AI_PROTECTED_WORKSPACE_IDS: '00000000-0000-4000-8000-0000000000ee',
      MEET_AI_DISABLED: enabled ? 'false' : 'true',
    },
  });

describe('chunk upload workspace gate (real access path)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.user.mockResolvedValue({ id: 'actor' });
    mocks.admin.mockResolvedValue({ from: mocks.from });
    bind();
    mocks.attestation.mockResolvedValue(null);
    mocks.resolve.mockImplementation(async ({ wsId }) =>
      wsId === 'personal' ? other : wsId
    );
    mocks.membership.mockResolvedValue({ ok: true });
    const query = {
      select: vi.fn(),
      eq: vi.fn(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: { id: meetingId, creator_id: 'actor', ws_id: workspaceId },
        error: null,
      }),
      insert: mocks.write,
      update: mocks.write,
      upsert: mocks.write,
      delete: mocks.write,
    };
    query.select.mockReturnValue(query);
    query.eq.mockReturnValue(query);
    const sessionQuery = {
      select: () => sessionQuery,
      eq: () => sessionQuery,
      maybeSingle: async () => ({
        data: {
          id: meetingId,
          protocol: 'legacy',
          notes_status: 'pending',
          ended_at: endedAt,
        },
        error: null,
      }),
      update: mocks.stopCapture,
    };
    mocks.stopCapture.mockReturnValue({
      eq: async () => ({ error: null }),
    });
    mocks.from.mockImplementation((table: string) =>
      table === 'meet_ai_sessions' ? sessionQuery : query
    );
  });

  it.each([
    ['kill switch', false, false],
    ['missing acceptance', true, false],
    ['unreadable acceptance', true, true],
  ])(
    'denies %s with zero database writes and zero provider calls',
    async (_label, enabled, unreadable) => {
      bind(enabled);
      if (unreadable)
        mocks.attestation.mockRejectedValue(new Error('lookup failed'));
      const response = await meetAiResponse(() =>
        transcribeMeetChunk(upload(), params(workspaceId))
      );
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({
        code: 'MEET_AI_WORKSPACE_NOT_ENABLED',
      });
      expect(mocks.from).toHaveBeenCalledExactlyOnceWith('workspace_meetings');
      expect(mocks.write).not.toHaveBeenCalled();
      expect(mocks.credits).not.toHaveBeenCalled();
      expect(mocks.generate).not.toHaveBeenCalled();
      expect(mocks.speaker).not.toHaveBeenCalled();
    }
  );

  it.each(['start', 'draft', 'finish'])(
    'denies the %s notes operation with missing or unreadable acceptance',
    async (action) => {
      for (const unavailable of ['missing', 'unreadable']) {
        if (unavailable === 'unreadable')
          mocks.attestation.mockRejectedValue(new Error('lookup failed'));
        const request = new Request('https://meet.tuturuuu.com/api/meet-ai/x', {
          method: 'POST',
          headers: { origin: 'https://meet.tuturuuu.com' },
          body: JSON.stringify({ action, sessionId: meetingId }),
        });
        const response = await meetAiResponse(() =>
          changeMeetAi(request, params(workspaceId))
        );
        expect(response.status).toBe(403);
        expect(await response.json()).toMatchObject({
          code: 'MEET_AI_WORKSPACE_NOT_ENABLED',
        });
      }
      expect(mocks.stopCapture).not.toHaveBeenCalled();
      expect(mocks.from).not.toHaveBeenCalledWith('meet_ai_chunks');
      expect(mocks.write).not.toHaveBeenCalled();
      expect(mocks.credits).not.toHaveBeenCalled();
      expect(mocks.generate).not.toHaveBeenCalled();
    }
  );

  it('passes a workspace with owner acceptance to the existing per-user consent gate', async () => {
    mocks.attestation.mockResolvedValue({
      workspaceId,
      actorId: 'actor',
      attestedAt: 1000,
      termsVersion: '2026-11-29',
      audience: 'adults-only',
    });
    const consent = vi.fn(async () => {
      throw new Error('test consent boundary');
    });
    await expect(
      transcribeMeetChunk(upload(), params(workspaceId), consent)
    ).rejects.toThrow('test consent boundary');
    expect(consent).toHaveBeenCalledWith('actor');
    expect(mocks.credits).not.toHaveBeenCalled();
  });

  it('fails closed on meeting lookup failure, including a personal lookup', async () => {
    bind();
    const query = {
      select: vi.fn(),
      eq: vi.fn(),
      maybeSingle: vi
        .fn()
        .mockResolvedValue({ data: null, error: new Error('stop here') }),
    };
    query.select.mockReturnValue(query);
    query.eq.mockReturnValue(query);
    mocks.from.mockReturnValue(query);
    for (const wsId of [other, 'personal']) {
      const response = await meetAiResponse(() =>
        transcribeMeetChunk(upload(), params(wsId))
      );
      // A failed lookup never reaches policy admission or provider work.
      expect(response.status).toBe(500);
      expect(mocks.from).toHaveBeenCalledWith('workspace_meetings');
    }
    expect(mocks.generate).not.toHaveBeenCalled();
  });
});
