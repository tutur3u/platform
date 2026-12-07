import { afterEach, expect, it, vi } from 'vitest';
import { renameMeetCall } from './meet-rename';

afterEach(() => vi.unstubAllGlobals());

function stubFetch(title: {
  name: string;
  wsId?: string;
  previousName?: string;
}) {
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    String(input).includes('/title')
      ? Response.json(title)
      : Response.json({
          meeting: { name: JSON.parse(String(init?.body)).name },
        })
  );
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('window', {
    location: { hostname: 'tuturuuu.com', origin: 'https://tuturuuu.com' },
  });
  return fetch;
}

it('saves the host’s stored name through the workspace meeting route', async () => {
  const fetch = stubFetch({
    name: 'Tuturuuu Strategic Planning',
    wsId: 'ws',
    previousName: 'Phuc x Dan strategic planning',
  });
  expect(
    await renameMeetCall('meeting', ' Tuturuuu Strategic Planning ')
  ).toEqual({ name: 'Tuturuuu Strategic Planning' });
  const [, [url, init]] = fetch.mock.calls;
  expect(String(url)).toContain('/api/v1/workspaces/ws/meetings/meeting');
  expect(init?.method).toBe('PUT');
  // The name and the name it replaces: the meeting keeps its time, and the
  // route retitles Calendar events that still carry the old name.
  expect(JSON.parse(String(init?.body))).toEqual({
    name: 'Tuturuuu Strategic Planning',
    previousName: 'Phuc x Dan strategic planning',
  });
});

it('stops after the title route when it returns no workspace', async () => {
  const fetch = stubFetch({ name: 'Renamed' });
  expect(await renameMeetCall('meeting', 'Renamed')).toEqual({
    name: 'Renamed',
  });
  expect(fetch).toHaveBeenCalledOnce();
});

it('keeps the rename when the workspace route fails', async () => {
  const fetch = vi.fn(async (input: RequestInfo | URL) =>
    String(input).includes('/title')
      ? Response.json({ name: 'Renamed', wsId: 'ws' })
      : Response.json({ error: 'nope' }, { status: 403 })
  );
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('window', {
    location: { hostname: 'tuturuuu.com', origin: 'https://tuturuuu.com' },
  });
  expect(await renameMeetCall('meeting', 'Renamed')).toEqual({
    name: 'Renamed',
  });
  expect(fetch).toHaveBeenCalledTimes(2);
});
