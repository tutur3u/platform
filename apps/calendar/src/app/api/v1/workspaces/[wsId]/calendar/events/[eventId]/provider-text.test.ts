import {
  encryptField,
  EncryptionUnavailableError,
} from '@tuturuuu/utils/encryption';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  createProvider: vi.fn(),
  decryptEvent: vi.fn(),
  encryptEvent: vi.fn(),
  eventSource: vi.fn(),
  getWorkspaceKey: vi.fn(),
  moveProvider: vi.fn(),
  nativePut: vi.fn(),
  outboundSource: vi.fn(),
  recoverablePut: vi.fn(),
  targetSource: vi.fn(),
  updateProvider: vi.fn(),
}));

vi.mock(
  '@/lib/calendar/google-color-operations/retained-generation-request-access',
  () => ({ getCalendarRetainedGeneration: vi.fn(async () => null) })
);
vi.mock(
  '@/lib/calendar/google-color-operations/route-handlers',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@/lib/calendar/google-color-operations/route-handlers')
    >()),
    handleRecoverableGooglePut: mocks.recoverablePut,
  })
);
vi.mock(
  '@/lib/calendar/google-color-operations/native-generation-routes',
  () => ({ handleRetainedNativeMutation: mocks.nativePut })
);
vi.mock('@tuturuuu/utils/calendar-shown-events', () => ({
  createShownEventsFilter: () => async (events: unknown[]) => events,
}));
vi.mock('@/lib/calendar-event-permission', () => ({
  authorizeCalendarEventManagement: mocks.authorize,
}));
vi.mock('@/lib/calendar/provider-writes', () => ({
  createProviderEvent: mocks.createProvider,
  deleteProviderEvent: vi.fn(),
  moveProviderEvent: mocks.moveProvider,
  updateProviderEvent: mocks.updateProvider,
}));
vi.mock('@/lib/calendar/source-resolver', () => ({
  resolveCalendarSource: mocks.targetSource,
  resolveCalendarSourceForEvent: mocks.eventSource,
}));
vi.mock('@/lib/calendar/sync-preferences', () => ({
  getCalendarSyncPreferences: async () => ({ settingsAvailable: true }),
  resolveOutboundSyncSource: mocks.outboundSource,
}));
vi.mock('@/lib/calendar/invitations/route-support', () => ({
  cancelGuestInvitationsBeforeDelete: vi.fn(),
}));
vi.mock('@/lib/calendar/recurrence/provider/readonly', () => ({
  providerReadonlyEventResponse: async () => null,
}));
vi.mock('@/lib/workspace-encryption', () => ({
  decryptEventFromStorage: mocks.decryptEvent,
  encryptEventForStorage: mocks.encryptEvent,
  getWorkspaceKeyForWrite: mocks.getWorkspaceKey,
}));

import { EventTextTooLongError } from '@/lib/calendar/event-text';
import { PUT } from './route';

const WS_ID = '00000000-0000-4000-8000-000000008611';
const EVENT_ID = '00000000-0000-4000-8000-000000008621';
const CONNECTION_ID = '00000000-0000-4000-8000-000000008631';
const KEY = Buffer.alloc(32);
const STORED_TITLE = 'QUJD'.repeat(10);
const native = { provider: 'tuturuuu', workspaceCalendarId: null };
const outlook = {
  provider: 'microsoft',
  connectionId: CONNECTION_ID,
  externalCalendarId: 'calendar',
  workspaceCalendarId: null,
};
const stored = {
  id: EVENT_ID,
  provider: 'microsoft',
  external_calendar_id: 'calendar',
  external_event_id: 'event',
  title: STORED_TITLE,
  description: '',
  location: null,
  start_at: '2026-08-10T09:00:00+00:00',
  end_at: '2026-08-10T10:00:00+00:00',
  is_encrypted: true,
};
const readable = { ...stored, title: 'Planning', is_encrypted: false };
const unreadable = [
  ['there is no key', stored],
  ['the key does not fit', { ...stored, is_encrypted: false }],
] as const;

function put(body: unknown, row: Record<string, unknown> = stored) {
  const update = vi.fn();
  const query: Record<string, unknown> = {
    maybeSingle: async () => ({ data: row, error: null }),
    single: async () => ({ data: row, error: null }),
  };
  for (const method of ['select', 'eq']) query[method] = () => query;
  query.update = (payload: unknown) => {
    update(payload);
    return query;
  };
  mocks.authorize.mockResolvedValue({
    sbAdmin: { from: () => query },
    userId: 'user-1',
    wsId: WS_ID,
  });
  const response = PUT(
    new Request(`https://calendar.test/events/${EVENT_ID}`, {
      method: 'PUT',
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
    }),
    { params: Promise.resolve({ wsId: WS_ID, eventId: EVENT_ID }) }
  );
  return { response, update };
}

function expectNothingSent() {
  expect(mocks.createProvider).not.toHaveBeenCalled();
  expect(mocks.moveProvider).not.toHaveBeenCalled();
  expect(mocks.updateProvider).not.toHaveBeenCalled();
}

describe('event text sent to an external calendar', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.decryptEvent.mockResolvedValue(readable);
    mocks.encryptEvent.mockImplementation(async (_wsId, fields) => ({
      ...fields,
      is_encrypted: true,
    }));
    mocks.eventSource.mockResolvedValue(outlook);
    mocks.getWorkspaceKey.mockResolvedValue(KEY);
    mocks.outboundSource.mockResolvedValue(null);
    mocks.updateProvider.mockResolvedValue({
      provider: 'microsoft',
      externalCalendarId: 'calendar',
      externalEventId: 'event',
    });
  });

  afterEach(() => vi.unstubAllEnvs());

  it.each([
    [{ title: 'Launch' }, ['title']],
    [{ start_at: '2026-08-10T08:00:00.000Z' }, ['time']],
    [{ title: 'Planning', location: 'Room 1', description: '' }, ['location']],
    [
      {
        title: 'Planning',
        start_at: '2026-08-10T09:00:00.000Z',
        end_at: '2026-08-10T10:00:00.000Z',
      },
      [],
    ],
  ])('names only the fields that %j changes', async (body, changedFields) => {
    const { response } = put(body);
    expect((await response).status).toBe(200);
    expect(mocks.updateProvider).toHaveBeenCalledWith(
      expect.objectContaining({ changedFields })
    );
  });

  it('hands over the text that is stored here', async () => {
    const storedText = expect.objectContaining({ title: 'Planning' });
    expect((await put({ title: 'Launch' }).response).status).toBe(200);
    expect(mocks.updateProvider).toHaveBeenCalledWith(
      expect.objectContaining({ storedText })
    );
    mocks.targetSource.mockResolvedValue(native);
    mocks.moveProvider.mockResolvedValue(null);
    const body = { title: 'Launch', source: { provider: 'tuturuuu' } };
    expect((await put(body).response).status).toBe(200);
    expect(mocks.moveProvider).toHaveBeenCalledWith(
      expect.objectContaining({ storedText })
    );
  });

  it('saves nothing when a longer original refuses the edit', async () => {
    mocks.updateProvider.mockRejectedValue(new EventTextTooLongError('edit'));
    const { response, update } = put({ title: 'Launch' });
    const result = await response;
    expect(result.status).toBe(409);
    expect(await result.json()).toMatchObject({ code: 'EVENT_TEXT_TOO_LONG' });
    expect(update).not.toHaveBeenCalled();
  });

  it.each(unreadable)('refuses an edit when %s', async (_name, decrypted) => {
    mocks.decryptEvent.mockResolvedValue(decrypted);
    const { response, update } = put({ start_at: '2026-08-10T08:00:00.000Z' });
    const result = await response;
    expect(result.status).toBe(400);
    expect(await result.json()).toMatchObject({ code: 'E2EE_KEY_UNAVAILABLE' });
    expectNothingSent();
    expect(update).not.toHaveBeenCalled();
  });

  it.each([
    ['into', native, outlook],
    ['out of', outlook, native],
  ])('refuses a move %s an external calendar', async (_name, from, to) => {
    mocks.decryptEvent.mockResolvedValue(stored);
    mocks.eventSource.mockResolvedValue(from);
    mocks.targetSource.mockResolvedValue(to);
    const { response, update } = put({
      source: { provider: 'microsoft', connectionId: CONNECTION_ID },
    });
    expect((await response).status).toBe(400);
    expectNothingSent();
    expect(update).not.toHaveBeenCalled();
  });

  it('refuses new text without a key before anything is sent', async () => {
    mocks.decryptEvent.mockResolvedValue(stored);
    mocks.getWorkspaceKey.mockResolvedValue(null);
    mocks.eventSource.mockResolvedValue(native);
    mocks.outboundSource.mockResolvedValue(outlook);
    const { response, update } = put(
      { title: 'Launch' },
      { ...stored, provider: 'tuturuuu' }
    );
    expect((await response).status).toBe(400);
    expectNothingSent();
    expect(update).not.toHaveBeenCalled();
  });

  it('keeps a time change here and marks the copy as failed', async () => {
    mocks.decryptEvent.mockResolvedValue(stored);
    mocks.eventSource.mockResolvedValue(native);
    mocks.outboundSource.mockResolvedValue(outlook);
    const { response, update } = put(
      { start_at: '2026-08-10T08:00:00.000Z' },
      { ...stored, provider: 'tuturuuu' }
    );
    expect((await response).status).toBe(200);
    expectNothingSent();
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        start_at: '2026-08-10T08:00:00.000Z',
        sync_status: 'failed',
      })
    );
  });

  it.each([
    ['the stored text', () => STORED_TITLE],
    ['older stored text', () => encryptField('Planning', KEY)],
  ])('refuses %s in place of a new title', async (_name, title) => {
    const { response, update } = put({ title: title(), locked: true });
    const result = await response;
    expect(result.status).toBe(400);
    expect(await result.json()).toMatchObject({ code: 'E2EE_KEY_UNAVAILABLE' });
    expectNothingSent();
    expect(update).not.toHaveBeenCalled();
  });

  it.each([
    ['the stored text', 'google', () => STORED_TITLE],
    ['older stored text', 'google', () => encryptField('Planning', KEY)],
    ['older stored text', 'tuturuuu', () => encryptField('Planning', KEY)],
  ])(
    'refuses %s of a %s event while recoverable changes are on',
    async (_name, provider, title) => {
      vi.stubEnv('CALENDAR_GOOGLE_COLOR_OPERATIONS_ENABLED', 'true');
      const { response, update } = put(
        { title: title() },
        { ...stored, provider }
      );
      const result = await response;
      expect(result.status).toBe(400);
      expect(await result.json()).toMatchObject({
        code: 'E2EE_KEY_UNAVAILABLE',
      });
      expect(mocks.recoverablePut).not.toHaveBeenCalled();
      expect(mocks.nativePut).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
    }
  );

  it('passes readable text on while recoverable changes are on', async () => {
    vi.stubEnv('CALENDAR_GOOGLE_COLOR_OPERATIONS_ENABLED', 'true');
    mocks.recoverablePut.mockResolvedValue(Response.json({}));
    const { response } = put(
      { title: 'Launch' },
      { ...stored, provider: 'google' }
    );
    expect((await response).status).toBe(200);
    expect(mocks.recoverablePut).toHaveBeenCalledOnce();
    expect(mocks.getWorkspaceKey).not.toHaveBeenCalled();
  });

  it.each([
    ['an Outlook event', outlook],
    ['a mirrored native event', native],
  ])('refuses new text for %s if the key is unusable', async (_name, from) => {
    mocks.eventSource.mockResolvedValue(from);
    mocks.outboundSource.mockResolvedValue(outlook);
    mocks.getWorkspaceKey.mockRejectedValue(new EncryptionUnavailableError());
    const { response, update } = put(
      { title: 'Launch' },
      { ...readable, provider: from.provider }
    );
    const result = await response;
    expect(result.status).toBe(400);
    expect(await result.json()).toMatchObject({ code: 'E2EE_KEY_UNAVAILABLE' });
    expectNothingSent();
    expect(update).not.toHaveBeenCalled();
  });

  it('still changes the time of a readable event without a usable key', async () => {
    mocks.getWorkspaceKey.mockRejectedValue(new EncryptionUnavailableError());
    const { response } = put(
      { start_at: '2026-08-10T08:00:00.000Z' },
      readable
    );
    expect((await response).status).toBe(200);
    expect(mocks.updateProvider).toHaveBeenCalledOnce();
  });

  it('says when text is too long for a move to Tuturuuu', async () => {
    mocks.targetSource.mockResolvedValue(native);
    mocks.moveProvider.mockRejectedValue(new EventTextTooLongError());
    const { response, update } = put({ source: { provider: 'tuturuuu' } });
    const result = await response;
    expect(result.status).toBe(409);
    expect(await result.json()).toMatchObject({ code: 'EVENT_TEXT_TOO_LONG' });
    expect(update).not.toHaveBeenCalled();
  });

  describe('a move to Tuturuuu with newer text in the original', () => {
    const newer = { title: 'Planning, moved', location: 'Room 2' };
    beforeEach(() => {
      mocks.targetSource.mockResolvedValue(native);
      mocks.moveProvider.mockImplementation(async ({ keepText }) => {
        await keepText(newer);
        return null;
      });
    });
    const body = { source: { provider: 'tuturuuu' } };

    it('stores it encrypted', async () => {
      const { response, update } = put(body);
      expect((await response).status).toBe(200);
      expect(mocks.encryptEvent).toHaveBeenCalledWith(WS_ID, newer, KEY);
      expect(update).toHaveBeenCalledWith(
        expect.objectContaining({
          ...newer,
          is_encrypted: true,
          provider: 'tuturuuu',
          external_event_id: null,
        })
      );
    });

    it('stores it next to a text that the edit changes', async () => {
      const { response, update } = put({ ...body, description: 'Agenda' });
      expect((await response).status).toBe(200);
      expect(update).toHaveBeenCalledWith(
        expect.objectContaining({ ...newer, description: 'Agenda' })
      );
    });

    it('stores it readable in a workspace without a key', async () => {
      const row = { ...stored, title: 'Planning', is_encrypted: false };
      mocks.getWorkspaceKey.mockResolvedValue(null);
      const { response, update } = put(body, row);
      expect((await response).status).toBe(200);
      expect(mocks.encryptEvent).not.toHaveBeenCalled();
      expect(update).toHaveBeenCalledWith(expect.objectContaining(newer));
    });

    it.each([
      ['there is no key', () => mocks.getWorkspaceKey.mockResolvedValue(null)],
      [
        'the key is unusable',
        () =>
          mocks.getWorkspaceKey.mockRejectedValue(
            new EncryptionUnavailableError()
          ),
      ],
    ])('refuses an encrypted event if %s', async (_name, prepare) => {
      prepare();
      const { response, update } = put(body);
      const result = await response;
      expect(result.status).toBe(400);
      expect(await result.json()).toMatchObject({
        code: 'E2EE_KEY_UNAVAILABLE',
      });
      expect(update).not.toHaveBeenCalled();
    });
  });

  it('still edits readable text that is marked as encrypted', async () => {
    const row = { ...stored, title: 'Planning' };
    mocks.decryptEvent.mockResolvedValue({ ...row, is_encrypted: false });
    const { response } = put({ title: 'Launch' }, row);
    expect((await response).status).toBe(200);
    expect(mocks.updateProvider).toHaveBeenCalledOnce();
  });
});
