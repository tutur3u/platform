import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  available: vi.fn(),
  room: vi.fn(),
  record: vi.fn(),
  lastChoice: vi.fn(),
  canStore: vi.fn(),
  getUserById: vi.fn(),
  access: { guest: true, userId: '' },
}));
vi.mock('server-only', () => ({}));
vi.mock(
  '../../../../../features/meeting-ai/server/room-consent-revision',
  () => ({
    beginMeetRoomWithdrawal: async () => 'all',
    settleMeetRoomWithdrawal: async () => undefined,
  })
);
vi.mock('next-intl/server', () => ({
  getTranslations: async ({ locale }: { locale: 'en' | 'vi' }) => {
    const { default: messages } =
      locale === 'vi'
        ? await import('../../../../../../../../apps/meet/messages/vi.json')
        : await import('../../../../../../../../apps/meet/messages/en.json');
    const strings = messages.meet.mira_consent as Record<string, string>;
    return (key: string, values?: { name: string }) =>
      values
        ? (strings[key] ?? '').replace('{name}', values.name)
        : strings[key];
  },
}));
vi.mock('next/server', () => ({ connection: async () => undefined }));
vi.mock('@opennextjs/cloudflare', () => ({
  getCloudflareContext: async () => ({}),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    auth: { admin: { getUserById: f.getUserById } },
  }),
}));
vi.mock(
  '../../../../../features/live-assistant/server/room-mira-authority',
  () => ({ readRoomMiraAvailability: f.available })
);
vi.mock(
  '../../../../../features/live-assistant/server/room-mira-acceptance',
  () => ({ acceptRoomMira: vi.fn(), endRoomMira: vi.fn() })
);
vi.mock(
  '../../../../../features/live-assistant/server/room-mira-evidence',
  () => ({
    recordMiraChoice: f.record,
    MiraChoiceRecordError: class extends Error {},
    canStoreMiraNoticeMode: f.canStore,
    readMiraBoxTickedByDefault: async () => false,
    readOpenMiraAcceptanceRevision: async () => 1,
    readOwnMiraLastChoice: f.lastChoice,
  })
);
vi.mock('@tuturuuu/meet-core/features/call/lib/call-access', () => ({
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
vi.mock('@tuturuuu/meet-core/features/call/server/room-service', () => ({
  callRoomService: f.room,
  guestPollRoomRoute: async (
    _request: Request,
    _id: string,
    run: (access: unknown) => Promise<unknown>
  ) =>
    Response.json(
      await run({
        user: { id: f.access.userId || '00000000-0000-4000-8000-0000000000d4' },
        guest: f.access.guest,
        meeting: { id: 'room', ws_id: 'ws' },
      })
    ),
}));

import { MIRA_ROOM_NOTICE_VERSION as version } from '@tuturuuu/realtime/meet';
import { miraNoticeHash } from '../../../../../features/live-assistant/mira-notice.fixtures';
import { POST } from './route';

const PENDING = '0b1e0d1c-2f3a-4b5c-8d6e-7f8091a2b3c4';
const params = { params: Promise.resolve({ meetingId: 'room' }) };
const post = (body: unknown) =>
  POST(
    new Request('https://meet.test/mira-room', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
    params
  );
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const choice = (overrides: Record<string, unknown> = {}) => ({
  action: 'choice',
  choice: 'on',
  version,
  acceptanceRevision: 1,
  source: 'confirm',
  textHash: miraNoticeHash(),
  locale: 'vi',
  ...overrides,
});
const view = {
  version,
  choice: null,
  lastChoice: null,
  acceptance: {
    revision: 1,
    acceptorName: 'Lan',
    accountConfirmationRequired: true,
  },
};
const roomCommands = () =>
  f.room.mock.calls.map(
    ([, command]) => (command as { action: string }).action
  );

beforeEach(() => {
  vi.resetAllMocks();
  f.access.guest = true;
  f.access.userId = '';
  f.available.mockResolvedValue(true);
  f.canStore.mockResolvedValue(true);
  f.record.mockResolvedValue(undefined);
  f.lastChoice.mockResolvedValue(null);
  f.room.mockImplementation(
    async (_access: unknown, command: { action: string; choice?: string }) =>
      command.action === 'mira.room.choice' && command.choice === 'on'
        ? { pendingId: PENDING, pendingUntil: Date.now() + 20_000, ...view }
        : view
  );
});
afterEach(() => vi.unstubAllEnvs());

describe('room Mira on needs the full notice hash', () => {
  it('records a tick box on whose hash covers the whole notice', async () => {
    expect((await post(choice())).status).toBe(200);
    expect(f.record).toHaveBeenCalledWith(
      expect.objectContaining({ choice: 'on', textHash: miraNoticeHash() })
    );
  });

  it('refuses an on whose hash is not the current full notice, before the room', async () => {
    for (const textHash of [
      'a'.repeat(64),
      sha('Mira is on, turned on by Lan'),
      miraNoticeHash({ locale: 'en' }),
    ])
      await expect(post(choice({ textHash }))).rejects.toMatchObject({
        status: 409,
        code: 'mira_notice_required',
      });
    expect(f.room).not.toHaveBeenCalled();
    expect(f.record).not.toHaveBeenCalled();
  });

  it('checks a Join on and a per-speaker on against their own notice', async () => {
    await expect(
      post(choice({ source: 'join', textHash: 'b'.repeat(64) }))
    ).rejects.toMatchObject({ status: 409, code: 'mira_notice_required' });
    await expect(
      post(choice({ noticeMode: 'self', textHash: miraNoticeHash() }))
    ).rejects.toMatchObject({ status: 409, code: 'mira_notice_required' });
    expect(f.room).not.toHaveBeenCalled();
  });

  it('never checks the notice of an off', async () => {
    expect(
      (await post(choice({ choice: 'off', textHash: 'c'.repeat(64) }))).status
    ).toBe(200);
  });
});

describe('the account flow needs a per-meeting choice under the room notice', () => {
  beforeEach(() => {
    vi.stubEnv('MEET_UX_V2', 'true');
    f.access.guest = false;
    f.access.userId = crypto.randomUUID();
    f.getUserById.mockResolvedValue({
      data: {
        user: {
          id: f.access.userId,
          app_metadata: { meet_mira_account_confirmation: '2026-11-25-v1' },
        },
      },
    });
  });

  it('refuses an automatic on from an account confirmation', async () => {
    await expect(
      post(
        choice({
          source: 'auto_on',
          expectedActorId: f.access.userId,
          textHash: sha('Mira is on, turned on by Lan'),
          locale: 'en',
        })
      )
    ).rejects.toMatchObject({ status: 403 });
    expect(f.room).not.toHaveBeenCalled();
    expect(f.record).not.toHaveBeenCalled();
  });

  it('refuses an on hashed over the account statement alone', async () => {
    await expect(
      post(
        choice({
          source: 'toggle',
          expectedActorId: f.access.userId,
          textHash: sha(
            (await import('../../../../../../../../apps/meet/messages/vi.json'))
              .default.meet.mira_consent.account_statement
          ),
        })
      )
    ).rejects.toMatchObject({ status: 409, code: 'mira_notice_required' });
    expect(roomCommands()).not.toContain('mira.room.choice');
    expect(f.record).not.toHaveBeenCalled();
  });

  it('records a toggle on hashed over the room notice', async () => {
    const textHash = miraNoticeHash({ accountFlow: true });
    const response = await post(
      choice({
        source: 'toggle',
        expectedActorId: f.access.userId,
        textHash,
      })
    );
    expect(response.status).toBe(200);
    expect(f.record).toHaveBeenCalledWith(
      expect.objectContaining({ choice: 'on', source: 'toggle', textHash })
    );
    expect(roomCommands()).toContain('mira.room.confirm');
  });
});
