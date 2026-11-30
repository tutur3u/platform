import { afterEach, expect, it, vi } from 'vitest';
import { askMeetAssistant } from './meet-call';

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
