import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ access: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@opennextjs/cloudflare', () => ({ getCloudflareContext: vi.fn() }));
vi.mock('@tuturuuu/satellite/auth', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({}));
vi.mock('@tuturuuu/ai/meetings/gemini', () => ({
  meetNotesSchema: { parse: (value: unknown) => value },
}));
vi.mock('./transcript-roster', async (original) => ({
  ...(await original<typeof import('./transcript-roster')>()),
  readTranscriptRoster: async () => new Map(),
}));
vi.mock('./access', async (original) => ({
  ...(await original<object>()),
  meetAiAccess: mocks.access,
}));

import { meetingAiStatus } from '../meeting-ai-status';
import { readMeetAi } from './sessions-read';

const id = '00000000-0000-4000-8000-000000000001';
const params = { params: Promise.resolve({ wsId: id, meetingId: id }) };
const createdAt = Date.parse('2026-01-01T10:00:00.000Z');
const session = (closedAfterMs: number, status = 'pending') => ({
  id,
  user_id: id,
  created_at: new Date(createdAt).toISOString(),
  ended_at: new Date(createdAt + closedAfterMs).toISOString(),
  notes_started_at: null,
  notes_status: status,
  notes: null,
  notes_cost_usd: null,
  notes_unpriced_attempts: 0,
});

async function view(row: object, chunks: object[] = []) {
  const results = [
    { data: [row], error: null },
    { data: chunks, error: null },
  ];
  mocks.access.mockResolvedValue({
    db: {
      from: () => {
        const result = results.shift();
        const chain: Record<string, unknown> = {};
        for (const key of ['select', 'eq', 'in', 'order', 'range'])
          chain[key] = () => chain;
        chain.then = (resolve: (value: unknown) => void) =>
          Promise.resolve(result).then(resolve);
        return chain;
      },
    },
    meetingId: id,
    wsId: id,
    user: { id },
    canManage: true,
  });
  const state = await readMeetAi(new Request('https://meet.test'), params);
  return {
    sessions: state.sessions.length,
    status: meetingAiStatus({
      isLoading: false,
      error: null,
      data: { ...state, available: true, configured: true },
      phase: null,
      capturing: false,
      creditFailure: null,
      now: createdAt + 30_000,
    }).kind,
  };
}

describe('a transcript start the room refused', () => {
  beforeEach(() => {
    vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'test-only');
  });

  it('leaves nothing behind, so the host can start again at once', async () => {
    expect(await view(session(320))).toEqual({ sessions: 0, status: 'idle' });
  });

  it('keeps a stopped session whose notes are still to be written', async () => {
    expect(await view(session(20_000))).toEqual({
      sessions: 1,
      status: 'processing',
    });
  });

  it('keeps a short session that saved audio', async () => {
    const chunk = {
      id: 'chunk',
      session_id: id,
      status: 'completed',
      transcript: 'Synthetic.',
      cost_usd: 0,
      usage: null,
    };
    expect(await view(session(320), [chunk])).toMatchObject({ sessions: 1 });
  });

  it('keeps a short session whose notes already ran', async () => {
    expect(await view(session(320, 'completed'))).toEqual({
      sessions: 1,
      status: 'ready',
    });
  });
});
