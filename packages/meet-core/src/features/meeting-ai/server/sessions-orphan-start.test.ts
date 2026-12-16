import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  close: vi.fn(),
  record: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@opennextjs/cloudflare', () => ({ getCloudflareContext: vi.fn() }));
vi.mock('@tuturuuu/satellite/auth', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({}));
vi.mock('@tuturuuu/ai/meetings/gemini', () => ({
  meetNotesSchema: { parse: (value: unknown) => value },
}));
vi.mock('./transcript-authority', () => ({
  requireMeetTranscriptPayer: async () => ({}),
}));
vi.mock('./transcript-fence', () => ({
  consentRequired: () => new Error('consent'),
  recordMeetTranscriptSession: mocks.record,
  requireMeetNotesSources: async () => {},
}));
vi.mock('./legacy-session-recovery', () => ({
  closeOrphanedLegacySession: mocks.close,
}));
vi.mock('./access', async (original) => ({
  ...(await original<object>()),
  meetAiAccess: mocks.access,
}));

import { MeetAiError, meetAiResponse } from './access';
import { changeMeetAi } from './sessions';

const id = '00000000-0000-4000-8000-000000000001';
const fresh = '00000000-0000-4000-8000-000000000002';
const params = { params: Promise.resolve({ wsId: id, meetingId: id }) };
const start = () =>
  new Request('https://meet.test', {
    method: 'POST',
    body: JSON.stringify({ action: 'start', protocol: 'legacy' }),
  });

function accessWith(inserts: Array<{ data: unknown; error: unknown }>) {
  const insert = vi.fn(() => {
    const chain: Record<string, unknown> = {
      select: () => chain,
      single: async () => inserts.shift(),
    };
    return chain;
  });
  mocks.access.mockResolvedValue({
    db: { from: () => ({ insert }) },
    meetingId: id,
    wsId: id,
    user: { id },
    checkAvailability: async () => {},
  });
  return insert;
}

const conflict = { data: null, error: { code: '23505' } };
const created = {
  data: { id: fresh, created_at: '2026-12-16T15:00:00Z' },
  error: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'test-only');
  mocks.record.mockResolvedValue(undefined);
});

it('starts after closing an orphaned session that blocked the meeting', async () => {
  const insert = accessWith([conflict, created]);
  mocks.close.mockResolvedValue(true);
  expect(await changeMeetAi(start(), params)).toEqual({
    sessionId: fresh,
    protocol: 'legacy',
  });
  expect(mocks.close).toHaveBeenCalledWith(
    expect.objectContaining({ meetingId: id, actorId: id })
  );
  expect(insert).toHaveBeenCalledTimes(2);
  expect(mocks.record).toHaveBeenCalledWith({
    meetingId: id,
    actorId: id,
    sessionId: fresh,
    active: true,
  });
});

it('refuses with 409 and inserts once more at most when the open session is kept', async () => {
  const insert = accessWith([conflict]);
  mocks.close.mockRejectedValue(
    new MeetAiError(409, 'A transcription session is already running')
  );
  const response = await meetAiResponse(() => changeMeetAi(start(), params));
  expect(response.status).toBe(409);
  expect(insert).toHaveBeenCalledTimes(1);
  expect(mocks.record).not.toHaveBeenCalled();
});

it('refuses with 409 when the retried insert still conflicts', async () => {
  const insert = accessWith([conflict, conflict]);
  mocks.close.mockResolvedValue(true);
  const response = await meetAiResponse(() => changeMeetAi(start(), params));
  expect(response.status).toBe(409);
  expect(insert).toHaveBeenCalledTimes(2);
});
