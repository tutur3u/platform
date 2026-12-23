import { clampWorkspaceCalendarPlaintextForEncryptedStorage } from '@tuturuuu/utils/encryption/event-text-limits';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const google = vi.hoisted(() => ({
  delete: vi.fn(),
  get: vi.fn(),
  insert: vi.fn(),
  move: vi.fn(),
  patch: vi.fn(),
}));
const outlook = vi.hoisted(() => ({
  delete: vi.fn(),
  get: vi.fn(),
  patch: vi.fn(),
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

import { moveProviderEvent, updateProviderEvent } from './provider-writes';

type Provider = 'google' | 'microsoft';
type Field = 'title' | 'description' | 'location';
const FIELDS = ['title', 'description', 'location'] as const;
const PROVIDERS = ['google', 'microsoft'] as const;
const CASES = PROVIDERS.flatMap((provider) =>
  FIELDS.map((field) => [provider, field] as const)
);

const source = (provider: string, externalCalendarId = 'calendar') =>
  ({
    provider,
    accessToken: 'synthetic',
    connectionId: '00000000-0000-4000-8000-000000000001',
    externalCalendarId,
    workspaceCalendarId: null,
  }) as never;
const native = { provider: 'tuturuuu', workspaceCalendarId: null } as never;

/** Text without repeats, so that a part of it is found in one place only. */
function words(word: string, count: number, separator = ' ') {
  return Array.from({ length: count }, (_, i) => word + (i + 1)).join(
    separator
  );
}

const full = {
  title: words('họp', 60),
  description: words('ghi chú ', 1200, '\r\n'),
  location: words('phòng', 200),
};
const stored = clampWorkspaceCalendarPlaintextForEncryptedStorage(full);
const time = {
  start_at: '2026-10-07T09:00:00Z',
  end_at: '2026-10-07T10:00:00Z',
};

function only(field: Field, text: string): Partial<typeof full> {
  return { [field]: text };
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

function edit(
  provider: Provider,
  text: Partial<typeof full>,
  storedText: typeof full = stored,
  other: 'time'[] = []
) {
  return updateProviderEvent({
    source: source(provider),
    existingEvent: {
      provider,
      external_calendar_id: 'calendar',
      external_event_id: 'event',
    },
    event: { ...storedText, ...text, ...time },
    changedFields: [...(Object.keys(text) as Field[]), ...other],
    storedText,
  });
}

function move(from: Provider, to: Provider | 'tuturuuu', text: typeof full) {
  return moveProviderEvent({
    fromSource: source(from, 'old'),
    toSource: to === 'tuturuuu' ? native : source(to, 'new'),
    existingEvent: {
      provider: from,
      external_calendar_id: 'old',
      external_event_id: 'event',
    },
    event: { ...text, ...time },
    changedFields: [...FIELDS],
    storedText: stored,
  });
}

/** The text fields that the only update of the original contained. */
function sent(provider: Provider) {
  if (provider === 'google') {
    expect(google.patch).toHaveBeenCalledOnce();
    const body = google.patch.mock.calls[0]?.[0].requestBody;
    return {
      title: body.summary,
      description: body.description,
      location: body.location,
    };
  }
  expect(outlook.patch).toHaveBeenCalledOnce();
  const body = outlook.patch.mock.calls[0]?.[0];
  return {
    title: body.subject,
    description: body.body?.content,
    location: body.location?.displayName,
  };
}

/** Ways in which reading the original can fail. */
const UNREADABLE = [
  { code: 'ETIMEDOUT' },
  { code: 503, statusCode: 503 },
  { code: 404, statusCode: 404 },
];

function events(provider: Provider) {
  return provider === 'google' ? google : outlook;
}

function expectOriginalUntouched() {
  for (const write of [
    google.delete,
    google.insert,
    google.move,
    google.patch,
    outlook.delete,
    outlook.patch,
    outlook.post,
  ])
    expect(write).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.resetAllMocks();
  provide(full);
  google.insert.mockResolvedValue({ data: { id: 'created' } });
  google.move.mockResolvedValue({ data: { id: 'event' } });
  outlook.post.mockResolvedValue({ id: 'created' });
});

/** The original after someone changed its beginning since the last sync. */
const changed = {
  title: `Dời ${full.title}`,
  description: `Dời ${full.description}`,
  location: `Dời ${full.location}`,
};

describe('an edit of an event whose text is longer in its original', () => {
  it('uses text that is shortened here', () => {
    for (const field of FIELDS)
      expect(stored[field].length).toBeLessThan(full[field].length - 20);
  });

  it.each(CASES)(
    'leaves the %s %s alone when only spaces differ',
    async (provider, field) => {
      for (const original of [full, changed]) {
        provide(original);
        await edit(provider, only(field, ` ${stored[field]}\n`));
        await edit(provider, only(field, original[field]));
      }
      expectOriginalUntouched();
    }
  );

  it.each(CASES)(
    'refuses every other %s %s, also with a new time',
    async (provider, field) => {
      const text = stored[field];
      for (const original of [full, changed]) {
        provide(original);
        for (const next of [
          text.slice(0, -2),
          text.slice(0, text.trim().lastIndexOf(' ')),
          full[field].slice(0, text.length + 2),
          `${text} thêm`,
          `Mới: ${text}`,
          // A text field turns line ends into plain ones when it is edited.
          `Mới: ${text.replaceAll('\r\n', '\n')}`,
          'Mới',
          '',
        ])
          for (const time of [[], ['time' as const]])
            await expect(
              edit(provider, only(field, next), stored, time)
            ).rejects.toThrow('Change it there');
      }
      expectOriginalUntouched();
    }
  );

  it.each(PROVIDERS)(
    'keeps newer %s text when an older copy comes with a new time',
    async (provider) => {
      provide(changed);
      const newer = clampWorkspaceCalendarPlaintextForEncryptedStorage(changed);
      for (const field of FIELDS)
        await expect(
          edit(provider, only(field, stored[field].trim()), newer, ['time'])
        ).rejects.toThrow('Change it there');
      expectOriginalUntouched();
    }
  );

  it.each(PROVIDERS)(
    'still sends a new time and a short new title to %s',
    async (provider) => {
      provide({ ...full, title: 'Họp' });
      await edit(
        provider,
        {
          title: 'Họp mới',
          description: stored.description.trim(),
          location: stored.location.trim(),
        },
        { ...stored, title: 'Họp' },
        ['time']
      );
      expect(sent(provider)).toEqual({ title: 'Họp mới' });
      const body =
        provider === 'google'
          ? google.patch.mock.calls[0]?.[0].requestBody
          : outlook.patch.mock.calls[0]?.[0];
      expect(body).toMatchObject({
        start: expect.anything(),
        end: expect.anything(),
      });
    }
  );

  it.each(CASES)(
    'changes a %s %s that is stored here in full',
    async (provider, field) => {
      const text = `Mới: ${full[field]}`;
      await edit(provider, only(field, text), full);
      expect(sent(provider)).toEqual({ [field]: text });
    }
  );

  it.each(
    PROVIDERS.flatMap((provider) =>
      UNREADABLE.map((failure) => [provider, failure] as const)
    )
  )('fails without a write when %s answers %o', async (provider, failure) => {
    // Only the first read fails, so a later one cannot hide a missing check.
    events(provider).get.mockRejectedValueOnce(failure);
    await expect(
      edit(provider, { title: stored.title.trim() }, stored, ['time'])
    ).rejects.toBe(failure);
    expectOriginalUntouched();
  });
});

describe('a move of an event whose text is longer in its original', () => {
  const trimmed = {
    title: stored.title.trim(),
    description: stored.description.trim(),
    location: stored.location.trim(),
  };

  it('keeps the full text within Google', async () => {
    await move('google', 'google', trimmed);
    expect(google.move).toHaveBeenCalledOnce();
    expect(google.patch).not.toHaveBeenCalled();
  });

  it.each([
    ['google', 'microsoft'],
    ['microsoft', 'google'],
  ] as const)('keeps the full text from %s to %s', async (from, to) => {
    await move(from, to, trimmed);
    if (to === 'google')
      expect(google.insert.mock.calls[0]?.[0].requestBody).toMatchObject({
        summary: full.title,
        description: full.description,
        location: full.location,
      });
    else
      expect(outlook.post.mock.calls[0]?.[0]).toMatchObject({
        subject: full.title,
        body: { content: full.description },
        location: { displayName: full.location },
      });
  });

  it.each(PROVIDERS)(
    'fails without a write when %s does not answer',
    async (from) => {
      const failure = { code: 503, statusCode: 503 };
      for (const to of ['google', 'microsoft', 'tuturuuu'] as const) {
        events(from).get.mockRejectedValueOnce(failure);
        await expect(move(from, to, trimmed)).rejects.toBe(failure);
      }
      expectOriginalUntouched();
    }
  );

  it.each(PROVIDERS)(
    'to Tuturuuu still works when the %s original is gone',
    async (from) => {
      const gone = { code: 404, statusCode: 404 };
      events(from).get.mockRejectedValue(gone);
      events(from).delete.mockRejectedValue(gone);
      await expect(move(from, 'tuturuuu', trimmed)).resolves.toBeNull();
    }
  );

  it.each(PROVIDERS)(
    'is refused before the %s original is given up',
    async (from) => {
      await expect(move(from, 'tuturuuu', trimmed)).rejects.toThrow(
        'too long to move here'
      );
      for (const to of ['google', 'microsoft', 'tuturuuu'] as const)
        await expect(
          move(from, to, { ...trimmed, title: 'Mới' })
        ).rejects.toThrow('Change it there');
      expectOriginalUntouched();
    }
  );
});
