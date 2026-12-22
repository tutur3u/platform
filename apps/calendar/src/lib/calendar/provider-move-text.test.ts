import { clampWorkspaceCalendarPlaintextForEncryptedStorage } from '@tuturuuu/utils/encryption/event-text-limits';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const google = vi.hoisted(() => ({
  delete: vi.fn(),
  get: vi.fn(),
  insert: vi.fn(),
}));
const outlook = vi.hoisted(() => ({
  delete: vi.fn(),
  get: vi.fn(),
  post: vi.fn(),
}));
vi.mock('@tuturuuu/google', () => ({
  google: { calendar: () => ({ events: google }) },
  OAuth2Client: class {
    setCredentials() {}
  },
}));
vi.mock('@tuturuuu/microsoft', () => ({
  createGraphClient: () => ({
    api: () => {
      const request: Record<string, unknown> = {
        ...outlook,
        header: () => request,
        select: () => request,
      };
      return request;
    },
  }),
}));

import { moveProviderEvent } from './provider-writes';

const source = (provider: string, externalCalendarId = 'calendar') =>
  ({
    provider,
    accessToken: 'synthetic',
    connectionId: '00000000-0000-4000-8000-000000000001',
    externalCalendarId,
    workspaceCalendarId: null,
  }) as never;
const native = { provider: 'tuturuuu', workspaceCalendarId: null } as never;

const full = {
  title: 'Họp kế hoạch '.repeat(18),
  description: 'Ghi chú dài '.repeat(900),
  location: 'Phòng họp '.repeat(90),
};
const stored = clampWorkspaceCalendarPlaintextForEncryptedStorage(full);

function move(
  from: 'google' | 'microsoft',
  to: 'google' | 'microsoft' | 'tuturuuu',
  text: Partial<typeof full> = {},
  changedFields: ('title' | 'description' | 'location')[] = [],
  keepText?: Parameters<typeof moveProviderEvent>[0]['keepText']
) {
  return moveProviderEvent({
    fromSource: source(from, 'old'),
    toSource: to === 'tuturuuu' ? native : source(to, 'new'),
    existingEvent: {
      provider: from,
      external_calendar_id: 'old',
      external_event_id: 'event',
    },
    event: {
      ...stored,
      ...text,
      start_at: '2026-10-07T09:00:00Z',
      end_at: '2026-10-07T10:00:00Z',
    },
    changedFields,
    keepText,
  });
}

function provide(text: typeof full) {
  google.get.mockResolvedValue({
    data: {
      id: 'event',
      summary: text.title,
      description: text.description,
      location: text.location,
    },
  });
  outlook.get.mockResolvedValue({
    subject: text.title,
    body: { contentType: 'text', content: text.description },
    location: { displayName: text.location },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  provide(full);
  google.insert.mockResolvedValue({ data: { id: 'created' } });
  outlook.post.mockResolvedValue({ id: 'created' });
});

describe('the text of an event that moves to another calendar', () => {
  it('starts from stored text that is shorter than the original', () => {
    for (const field of ['title', 'description', 'location'] as const)
      expect(stored[field].length).toBeLessThan(full[field].length);
  });

  it.each(['google', 'microsoft'] as const)(
    'stays complete from %s to Outlook',
    async (from) => {
      await move(from, 'microsoft');
      expect(outlook.post).toHaveBeenCalledWith(
        expect.objectContaining({
          subject: full.title,
          body: { contentType: 'text', content: full.description },
          location: { displayName: full.location },
        })
      );
    }
  );

  it('stays complete from Outlook to Google', async () => {
    await move('microsoft', 'google');
    expect(google.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        requestBody: expect.objectContaining({
          summary: full.title,
          description: full.description,
          location: full.location,
        }),
      })
    );
  });

  it.each([
    ['google', 'microsoft'],
    ['microsoft', 'google'],
  ] as const)(
    'comes from an original that changed since the last sync, %s to %s',
    async (from, to) => {
      const edited = {
        title: `Mới: ${full.title}`,
        description: `Mới: ${full.description}`,
        location: 'Phòng 2',
      };
      provide(edited);
      await move(from, to);
      if (to === 'google')
        expect(google.insert).toHaveBeenCalledWith(
          expect.objectContaining({
            requestBody: expect.objectContaining({
              summary: edited.title,
              description: edited.description,
              location: edited.location,
            }),
          })
        );
      else
        expect(outlook.post).toHaveBeenCalledWith(
          expect.objectContaining({
            subject: edited.title,
            body: { contentType: 'text', content: edited.description },
            location: { displayName: edited.location },
          })
        );
    }
  );

  it('keeps a new title that the edit sets', async () => {
    const title = full.title.slice(0, 12);
    await move('microsoft', 'google', { title }, ['title']);
    expect(google.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        requestBody: expect.objectContaining({
          summary: title,
          description: full.description,
        }),
      })
    );
  });

  it.each(['google', 'microsoft'] as const)(
    'is not given up by a move from %s to Tuturuuu',
    async (from) => {
      await expect(move(from, 'tuturuuu')).rejects.toThrow(
        'too long to move here'
      );
      expect(google.delete).not.toHaveBeenCalled();
      expect(outlook.delete).not.toHaveBeenCalled();
    }
  );

  it.each(['title', 'description', 'location'] as const)(
    'is not given up when a long %s changed since the last sync',
    async (field) => {
      const short = { title: 'Họp', description: 'Ghi chú', location: 'P1' };
      provide({ ...short, [field]: `Mới: ${full[field]}` });
      for (const text of [short[field], stored[field]])
        await expect(
          move('microsoft', 'tuturuuu', { ...short, [field]: text })
        ).rejects.toThrow('too long to move here');
      expect(outlook.delete).not.toHaveBeenCalled();
    }
  );

  it('moves to Tuturuuu when the edit replaces the long text', async () => {
    const text = { title: 'Họp', description: 'Ghi chú', location: 'Phòng 1' };
    await move('microsoft', 'tuturuuu', text, [
      'title',
      'description',
      'location',
    ]);
    expect(outlook.delete).toHaveBeenCalledOnce();
  });

  it('moves short text to Tuturuuu', async () => {
    const text = { title: 'Họp', description: 'Ghi chú', location: 'Phòng 1' };
    provide(text);
    await move('google', 'tuturuuu', text);
    expect(google.delete).toHaveBeenCalledOnce();
  });

  it.each(['google', 'microsoft'] as const)(
    'hands newer text of a %s event over before the original is deleted',
    async (from) => {
      const old = { title: 'Họp', description: 'Ghi chú', location: 'P1' };
      provide({ title: 'Họp mới', description: '', location: 'P1' });
      const keepText = vi.fn(async () => {
        expect(google.delete).not.toHaveBeenCalled();
        expect(outlook.delete).not.toHaveBeenCalled();
      });
      await move(from, 'tuturuuu', old, [], keepText);
      expect(keepText).toHaveBeenCalledOnce();
      expect(keepText).toHaveBeenCalledWith({
        title: 'Họp mới',
        description: '',
      });
      expect(
        from === 'google' ? google.delete : outlook.delete
      ).toHaveBeenCalledOnce();
    }
  );

  it('hands over no equal text, edited field or missing title', async () => {
    const old = { title: 'Họp', description: 'Ghi chú', location: 'P1' };
    const keepText = vi.fn(async () => undefined);
    provide(old);
    await move('google', 'tuturuuu', old, [], keepText);
    provide({ ...old, title: 'Họp cũ' });
    await move('google', 'tuturuuu', old, ['title'], keepText);
    provide({ ...old, title: '' });
    await move('google', 'tuturuuu', old, [], keepText);
    expect(keepText).not.toHaveBeenCalled();
    expect(google.delete).toHaveBeenCalledTimes(3);
  });

  it.each(['google', 'microsoft'] as const)(
    'keeps the %s original when its newer text cannot be prepared',
    async (from) => {
      const old = { title: 'Họp', description: 'Ghi chú', location: 'P1' };
      provide({ ...old, title: 'Họp mới' });
      await expect(
        move(from, 'tuturuuu', old, [], async () => {
          throw new Error('no key');
        })
      ).rejects.toThrow('no key');
      expect(google.delete).not.toHaveBeenCalled();
      expect(outlook.delete).not.toHaveBeenCalled();
    }
  );

  it('moves to Tuturuuu when the original no longer exists', async () => {
    outlook.get.mockRejectedValue({ statusCode: 404 });
    outlook.delete.mockRejectedValue({ statusCode: 404 });
    await expect(move('microsoft', 'tuturuuu')).resolves.toBeNull();
  });

  it('stops when the original cannot be read', async () => {
    outlook.get.mockRejectedValue({ statusCode: 503 });
    await expect(move('microsoft', 'google')).rejects.toMatchObject({
      statusCode: 503,
    });
    expect(google.insert).not.toHaveBeenCalled();
    expect(outlook.delete).not.toHaveBeenCalled();
  });
});
