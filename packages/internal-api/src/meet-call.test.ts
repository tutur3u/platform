import { afterEach, expect, it, vi } from 'vitest';
import {
  askMeetAssistant,
  forgetMeetCallGuest,
  getMeetCallSettings,
  updateMeetCallSettings,
} from './meet-call';

afterEach(() => vi.unstubAllGlobals());

it.each([true, undefined] as const)(
  'serializes the optional attendee flag as %s',
  async (attendee) => {
    const fetch = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        Response.json({ ok: true })
    );
    vi.stubGlobal('fetch', fetch);
    vi.stubGlobal('window', {
      location: {
        hostname: 'meet.tuturuuu.com',
        origin: 'https://meet.tuturuuu.com',
      },
    });
    await askMeetAssistant(
      'meeting/id',
      'mention',
      'UTC',
      'workspace',
      attendee
    );
    const [url, options] = fetch.mock.calls[0] ?? [];
    expect(url).toBe('/api/meet-call/meeting%2Fid/assistant');
    expect(options?.method).toBe('POST');
    expect(JSON.parse(String(options?.body))).toEqual({
      messageId: 'mention',
      timezone: 'UTC',
      workspaceId: 'workspace',
      ...(attendee === true ? { attendee } : {}),
    });
  }
);

it('reads and changes a meeting’s settings with only the changed ones', async () => {
  const stored = { ended: false, limits: {}, settings: { skipLobby: true } };
  const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
    Response.json(stored)
  );
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('window', {
    location: {
      hostname: 'meet.tuturuuu.com',
      origin: 'https://meet.tuturuuu.com',
    },
  });
  expect(await getMeetCallSettings('meeting/id')).toEqual(stored);
  expect(
    await updateMeetCallSettings('meeting/id', { skipLobby: true })
  ).toEqual(stored);
  const [[readUrl, read], [writeUrl, write]] = fetch.mock.calls as [
    [string, RequestInit],
    [string, RequestInit],
  ];
  expect(readUrl).toBe('/api/meet-call/meeting%2Fid/settings');
  expect(read.cache).toBe('no-store');
  expect(writeUrl).toBe(readUrl);
  expect(write.method).toBe('PATCH');
  expect(JSON.parse(String(write.body))).toEqual({ skipLobby: true });
});

it('ends a guest session even when the page closes right after', async () => {
  const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
    Response.json({ ok: true })
  );
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('window', {
    location: {
      hostname: 'meet.tuturuuu.com',
      origin: 'https://meet.tuturuuu.com',
    },
  });
  const { signal } = new AbortController();
  await forgetMeetCallGuest('meeting/id', { signal });
  expect(fetch).toHaveBeenCalledOnce();
  expect(String(fetch.mock.calls[0]?.[0])).toContain(
    '/api/meet-call/meeting%2Fid/guest'
  );
  expect(fetch.mock.calls[0]?.[1]).toMatchObject({
    method: 'DELETE',
    keepalive: true,
    signal,
  });
});
