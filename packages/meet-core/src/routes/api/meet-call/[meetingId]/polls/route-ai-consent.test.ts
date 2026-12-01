import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  guestAccess: vi.fn(),
  guestCookie: vi.fn(),
  session: vi.fn(),
  fetch: vi.fn(),
  action: vi.fn(),
  consent: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('../../../../../features/call/server/ai-data-consent', () => ({
  requireMeetAiDataConsent: mocks.consent,
}));
vi.mock('next/server', () => ({ connection: vi.fn() }));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: mocks.guestCookie }),
}));
vi.mock('@tuturuuu/meet-core/features/call/lib/guest-access', () => ({
  getMeetGuestCallAccess: mocks.guestAccess,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
}));
vi.mock('@tuturuuu/storage-core/workspace-storage-provider', () => ({
  WorkspaceStorageError: class extends Error {},
}));
vi.mock('@tuturuuu/utils/account-benefits-server', () => ({
  AccountServiceError: class extends Error {},
}));
vi.mock('@tuturuuu/meet-core/features/call/lib/call-access', () => ({
  getMeetCallAccess: mocks.access,
  MeetCallAccessError: class extends Error {
    constructor(
      public status: number,
      message: string
    ) {
      super(message);
    }
  },
}));
vi.mock('../../../../../features/call/lib/call-session', () => ({
  getMeetCallSession: mocks.session,
}));
vi.mock('../../../../../features/call/server/polls', async () => {
  const { pollMutationSchema } =
    await import('@tuturuuu/realtime/meet/room-polls');
  const { z } = await import('zod');
  return {
    pollActionSchema: z.union([
      pollMutationSchema,
      z.object({
        action: z.enum(['mira_draft', 'mira_summarize', 'mira_analyze']),
        pollId: z.uuid().optional(),
        locale: z.enum(['en', 'vi']),
      }),
    ]),
    runPollAction: mocks.action,
  };
});

import { POST } from './route';

const id = '7f2a528e-3bff-40ee-bfda-5b944ad03ed8';
const url = `https://meet.test/api/meet-call/${id}/polls`;
const params = { params: Promise.resolve({ meetingId: id }) };
const post = (input: unknown) =>
  POST(
    new Request(url, {
      method: 'POST',
      headers: { origin: 'https://meet.test' },
      body: JSON.stringify(input),
    }),
    params
  );

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('fetch', mocks.fetch);
  mocks.access.mockResolvedValue({
    user: { id: 'host' },
    meeting: { id, ws_id: 'workspace' },
    displayName: 'Host',
    isHost: true,
    canReadWorkspace: true,
  });
  mocks.session.mockResolvedValue({
    realtimeUrl: 'wss://rt.test/socket',
    token: 'test-token',
  });
  mocks.action.mockResolvedValue({ ok: true });
});

afterEach(() => vi.unstubAllGlobals());

it.each(['mira_draft', 'mira_summarize', 'mira_analyze'])(
  'requires AI data consent before %s reaches the provider',
  async (action) => {
    const { MeetCallAccessError } =
      await import('@tuturuuu/meet-core/features/call/lib/call-access');
    mocks.consent.mockRejectedValueOnce(
      new MeetCallAccessError(403, 'AI data consent required')
    );
    const response = await post({ action, pollId: id, locale: 'en' });
    expect(response.status).toBe(403);
    expect(mocks.consent).toHaveBeenCalledWith(expect.any(Request), 'host');
    expect(mocks.action).not.toHaveBeenCalled();
  }
);

it('lets ordinary poll actions through without the AI consent check', async () => {
  const response = await post({ action: 'close', pollId: id });
  expect(response.status).toBe(200);
  expect(mocks.consent).not.toHaveBeenCalled();
});
