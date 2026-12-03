import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('../../call/server/room-service', () => ({
  callRoomService: vi.fn(async () => ({})),
}));
vi.mock('./workspace-acceptance', () => ({
  readStoredMeetAiWorkspaceOptIn: vi.fn(async () => 'terms_required'),
}));
vi.mock('./mira-attestation', () => ({
  readMiraWorkspaceOwnerId: vi.fn(async () => OWNER),
}));
vi.mock('../../call/lib/call-access', () => ({
  MeetCallAccessError: class extends Error {
    constructor(
      public status: number,
      message: string,
      public code?: string
    ) {
      super(message);
    }
  },
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
}));
vi.mock('@opennextjs/cloudflare', () => ({
  getCloudflareContext: async () => {
    throw new Error('no bindings');
  },
}));

const OWNER = '22222222-2222-4222-8222-222222222222';
const WS = '11111111-1111-4111-8111-111111111111';
const MEMBER = '33333333-3333-4333-8333-333333333333';
const MEETING = '44444444-4444-4444-8444-000000000001';

type NoticeTarget = { workspaceId: string; ownerId: string; meetingId: string };

/**
 * Check-then-insert with a gap, shared by every isolate copy. A correct
 * coordinator lets only one create run.
 */
function racyStore() {
  const rows: NoticeTarget[] = [];
  const pause = () => new Promise((resolve) => setTimeout(resolve, 30));
  return {
    rows,
    store: {
      async hasNotice(target: NoticeTarget) {
        await pause();
        return rows.some((row) => row.meetingId === target.meetingId);
      },
      async countSince() {
        await pause();
        return rows.length;
      },
      async create(target: NoticeTarget) {
        await pause();
        rows.push(target);
      },
    },
  };
}

const access = (meetingId: string) =>
  ({
    user: { id: MEMBER },
    meeting: { id: meetingId, ws_id: WS },
    isHost: false,
    canReadWorkspace: true,
  }) as never;

async function loadNotifier() {
  vi.resetModules();
  return import('./mira-owner-notice');
}

beforeEach(() => {
  vi.resetModules();
});

describe('concurrent Mira owner notices', () => {
  it('keeps one notice when parallel callers do not share an isolate', async () => {
    const { rows, store } = racyStore();
    const callers = [];
    for (let n = 0; n < 4; n++) callers.push(await loadNotifier());
    const results = await Promise.all(
      callers.map((mod) =>
        mod.notifyMiraOwnerOfEnableRequest(
          access(MEETING),
          store,
          () => new Date('2026-12-03T03:00:00Z')
        )
      )
    );
    expect(results.filter((result) => result === 'sent')).toHaveLength(1);
    expect(rows).toHaveLength(1);
  });
});
