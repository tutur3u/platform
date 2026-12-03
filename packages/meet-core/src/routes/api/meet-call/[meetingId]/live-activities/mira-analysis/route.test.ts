import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  cookies: vi.fn(),
  getMeetCallAccess: vi.fn(),
  analyze: vi.fn(),
}));

const { AccessError } = vi.hoisted(() => ({
  AccessError: class extends Error {
    constructor(
      public status: number,
      message: string,
      public code?: string
    ) {
      super(message);
    }
  },
}));

vi.mock('server-only', () => ({}));
vi.mock('../../../../../../features/call/server/ai-data-consent', () => ({
  requireMeetAiDataConsent: async () => undefined,
}));
vi.mock('next/headers', () => ({
  cookies: mocks.cookies,
}));
vi.mock('@tuturuuu/storage-core/workspace-storage-provider', () => ({
  WorkspaceStorageError: class extends Error {
    status = 500;
  },
}));
vi.mock('@tuturuuu/utils/account-benefits-server', () => ({
  AccountServiceError: class extends Error {
    status = 500;
  },
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
}));
vi.mock('../../../../../../features/call/lib/call-access', () => ({
  MeetCallAccessError: AccessError,
  getMeetCallAccess: mocks.getMeetCallAccess,
}));
vi.mock('../../../../../../features/call/lib/guest-access', () => ({
  getMeetGuestCallAccess: vi.fn(),
}));
vi.mock(
  '../../../../../../features/call/server/live-activities/mira-assessment-analysis',
  () => ({
    analyzeMeetAssessment: mocks.analyze,
  })
);

import { POST } from './route';

const MEETING_ID = '9987d372-ee63-4228-8b17-3757ca5d1ccf';
const ORIGIN = 'https://meet.tuturuuu.com';
const URL = `${ORIGIN}/api/meet-call/${MEETING_ID}/live-activities/mira-analysis`;
const params = Promise.resolve({ meetingId: MEETING_ID });
const MAX_BODY_BYTES = 256;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.cookies.mockResolvedValue({ get: () => undefined });
  mocks.getMeetCallAccess.mockResolvedValue({
    user: { id: 'host-1' },
    meeting: { id: MEETING_ID, ws_id: 'ws-1' },
    isHost: true,
    canReadWorkspace: true,
  });
  mocks.analyze.mockResolvedValue({ kind: 'empty' });
});

/** One-byte pulls so a reader that ignores the cap consumes the whole stream. */
function streamedBody(total: number) {
  let pulled = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (pulled >= total) {
        controller.close();
        return;
      }
      controller.enqueue(new Uint8Array([0x61]));
      pulled += 1;
    },
  });
  return {
    body,
    pulled: () => pulled,
  };
}

describe('POST /api/meet-call/[meetingId]/live-activities/mira-analysis', () => {
  it('rejects a streamed body with no Content-Length once it passes the cap', async () => {
    const stream = streamedBody(MAX_BODY_BYTES + 40);
    const request = new Request(URL, {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      body: stream.body,
      duplex: 'half',
    } as RequestInit);
    expect(request.headers.get('content-length')).toBeNull();
    const response = await POST(request, { params });
    expect(response.status).toBe(413);
    // Cancel stops the body on the byte past the cap. The platform may already
    // have queued one more chunk by then; it is not read.
    expect(stream.pulled()).toBeLessThanOrEqual(MAX_BODY_BYTES + 2);
    expect(mocks.analyze).not.toHaveBeenCalled();
  });
});
