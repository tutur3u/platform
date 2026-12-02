import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  language: undefined as string | undefined,
  start: vi.fn(),
  callRoomService: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@opennextjs/cloudflare', () => ({
  getCloudflareContext: async () => ({
    env: {
      MEET_ROOM_VOICE_ENABLED: 'true',
      MEET_ROOM_VOICE: {
        idFromName: (name: string) => name,
        get: () => ({ fetch: m.start }),
      },
    },
  }),
}));
vi.mock('@tuturuuu/ai/credits/check-credits', () => ({
  checkAiCredits: async () => ({ allowed: true }),
}));
vi.mock('@tuturuuu/utils/meet-event-room-contract', () => ({
  eventRoomTokenPolicy: vi.fn(),
}));
vi.mock('../../../runtime', () => ({ MEETING_APP: 'meet' }));
vi.mock('../../../cloudflare/live/workspace-key', () => ({
  meetAiBrokerPolicy: () => 'legacy-env',
  readLiveWorkspaceKeyRef: vi.fn(),
  resolveLivePlatformKey: vi.fn(),
}));
vi.mock('../../call/lib/call-access', () => ({
  MeetCallAccessError: class extends Error {
    constructor(
      readonly status: number,
      message: string
    ) {
      super(message);
    }
  },
}));
vi.mock('../../call/server/ai-data-consent', () => ({
  requireMeetAiDataConsent: async () => undefined,
}));
vi.mock('../../call/server/room-service', () => ({
  callRoomService: m.callRoomService,
  guestPollRoomRoute: (
    _request: Request,
    _meetingId: string,
    handler: (access: unknown) => unknown
  ) => handler(access),
}));
vi.mock('../../meeting-ai/server/workspace-gate', () => ({
  passesMeetAiOperatorControls: () => true,
}));
vi.mock('./account-confirmation', () => ({
  requireMiraAccountConfirmation: async () => undefined,
  usesMiraAccountConfirmation: () => false,
}));
vi.mock('./meet-ai-credit-source', () => ({
  creditSourceUnavailable: () => new Error('Credit source unavailable'),
}));
vi.mock('./meet-ai-settings', () => ({
  resolveRoomAiPayer: async () => ({
    sourceKind: 'host_workspace',
    workspaceId,
    revalidate: async () => undefined,
  }),
}));
vi.mock('./room-mira-authority', () => ({
  requireRoomMiraAuthority: async () => undefined,
  requireRoomMiraFence: async () => undefined,
}));

import { roomVoiceTicket } from '../../../cloudflare/room-voice/contracts';
import { meetRoomVoiceRoute } from './room-voice-route';

const meetingId = '5e5217de-9bb3-4e20-8d99-526ad3e7e34f';
const workspaceId = '0f1a64f7-780f-4d30-9d72-5530f204e95c';
const access = {
  guest: false,
  isHost: true,
  displayName: 'Host',
  user: { id: '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2691' },
  meeting: { id: meetingId, ws_id: workspaceId },
};

async function invite(locale?: string) {
  await meetRoomVoiceRoute(
    new Request(`https://meet.test/api/meet-call/${meetingId}/mira-room`, {
      method: 'POST',
      headers: locale ? { cookie: `theme=dark; NEXT_LOCALE=${locale}` } : {},
      body: JSON.stringify({ action: 'invite' }),
    }),
    meetingId
  );
  expect(m.start).toHaveBeenCalledOnce();
  const [url, init] = m.start.mock.calls[0] as [string, { body: string }];
  expect(url).toBe('https://room-voice.internal/start');
  // The Durable Object accepts only payloads its strict ticket schema allows.
  return roomVoiceTicket.parse(JSON.parse(init.body));
}

beforeEach(() => {
  vi.clearAllMocks();
  m.language = undefined;
  m.start.mockResolvedValue(new Response(null, { status: 200 }));
  m.callRoomService.mockImplementation(
    async (
      _access: unknown,
      command: { action: string; sessionId?: string }
    ) =>
      command.action === 'invite'
        ? {
            voice: {
              id: command.sessionId,
              expiresAt: 2_000_000_000_000,
              mode: 'addressed',
            },
            language: m.language,
          }
        : {
            voice: null,
            consented: false,
            hasSourceSlot: false,
            sourceCapacityReached: false,
            canManage: true,
          }
  );
});

describe('meetRoomVoiceRoute invite language', () => {
  it('starts Mira in the room meeting language over the inviter locale', async () => {
    m.language = 'ja-JP';
    expect((await invite('vi')).language).toBe('ja-JP');
  });

  it('falls back to the inviting host locale when the room has none', async () => {
    expect((await invite('vi')).language).toBe('vi-VN');
  });

  it('ignores a room value outside the catalog and uses the locale', async () => {
    m.language = 'xx-YY';
    expect((await invite('fr')).language).toBe('fr-FR');
  });

  it('defaults to English without a room setting or locale', async () => {
    expect((await invite()).language).toBe('en-US');
  });
});
