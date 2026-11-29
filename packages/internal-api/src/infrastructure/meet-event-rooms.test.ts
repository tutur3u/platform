import { describe, expect, it, vi } from 'vitest';
import { InternalApiError } from '../internal-api-error';
import {
  archiveMeetEventRoom,
  createMeetEventRoom,
  deleteMeetEventRoom,
  getMeetEventRoom,
  getMeetEventRoomJoin,
  listMeetEventRooms,
  meetEventRoomErrorCode,
  meetEventRoomShareUrl,
  searchMeetEventRoomPeople,
  updateMeetEventRoom,
} from './meet-event-rooms';

function client(response: Response) {
  const fetchMock = vi.fn().mockResolvedValue(response);
  return {
    fetchMock,
    options: {
      baseUrl: 'https://web.test',
      fetch: fetchMock as unknown as typeof fetch,
    },
  };
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function call(fetchMock: ReturnType<typeof vi.fn>) {
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  const parsed = new URL(url);
  return {
    path: `${parsed.pathname}${parsed.search}`,
    method: init.method ?? 'GET',
    body: init.body,
  };
}

describe('Meet event room client', () => {
  it('pages the admin list with the after cursor', async () => {
    const { fetchMock, options } = client(
      json({ rooms: [], nextCursor: null })
    );
    await listMeetEventRooms(
      { after: '0b7c2f7e-6d3c-4d55-8a41-8d6f1c1f4a10' },
      options
    );
    expect(call(fetchMock)).toMatchObject({
      path: '/api/v1/admin/meet/event-rooms?after=0b7c2f7e-6d3c-4d55-8a41-8d6f1c1f4a10',
      method: 'GET',
    });
  });

  it.each([
    [
      'reads',
      (o: object) => getMeetEventRoom('edufest-meet', o),
      'GET',
      '/edufest-meet',
    ],
    [
      'patches',
      (o: object) => updateMeetEventRoom('edufest-meet', { enabled: false }, o),
      'PATCH',
      '/edufest-meet',
    ],
    [
      'archives',
      (o: object) => archiveMeetEventRoom('edufest-meet', o),
      'POST',
      '/edufest-meet/archive',
    ],
  ])('%s a room by slug', async (_label, run, method, suffix) => {
    const { fetchMock, options } = client(json({ room: {} }));
    await run(options);
    expect(call(fetchMock)).toMatchObject({
      path: `/api/v1/admin/meet/event-rooms${suffix}`,
      method,
    });
  });

  it('creates at the collection and deletes with 204', async () => {
    const created = client(json({ room: {} }, 201));
    await createMeetEventRoom(
      {
        slug: 'edufest-meet',
        wsId: 'a65cebd7-3a8c-4883-a3d9-82f9703d652f',
        title: 'EduFest',
        hostIds: ['1b4e28ba-2fa1-11d2-883f-0016d3cca427'],
      },
      created.options
    );
    expect(call(created.fetchMock)).toMatchObject({
      path: '/api/v1/admin/meet/event-rooms',
      method: 'POST',
    });

    const removed = client(new Response(null, { status: 204 }));
    await expect(
      deleteMeetEventRoom('edufest-meet', removed.options)
    ).resolves.toBeUndefined();
    expect(call(removed.fetchMock).method).toBe('DELETE');
  });

  it('looks up the public join route and exposes the error code', async () => {
    const ok = client(json({ callPath: '/r/x' }));
    await getMeetEventRoomJoin('edufest-meet', ok.options);
    expect(call(ok.fetchMock).path).toBe(
      '/api/v1/meet/event-rooms/edufest-meet/join'
    );

    const denied = client(json({ error: 'room_disabled' }, 410));
    const error = await getMeetEventRoomJoin(
      'edufest-meet',
      denied.options
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(InternalApiError);
    expect((error as InternalApiError).status).toBe(410);
    expect(meetEventRoomErrorCode(error)).toBe('room_disabled');
  });

  it('searches people with an explicit query and keeps Retry-After', async () => {
    const ok = client(json({ people: [] }));
    await searchMeetEventRoomPeople('ngoc anh', ok.options);
    expect(call(ok.fetchMock)).toMatchObject({
      path: '/api/v1/admin/meet/event-rooms/people?query=ngoc+anh',
      method: 'GET',
    });

    const limited = client(
      new Response(JSON.stringify({ error: 'rate_limited' }), {
        status: 429,
        headers: { 'Content-Type': 'application/json', 'Retry-After': '42' },
      })
    );
    const error = await searchMeetEventRoomPeople(
      'ngoc',
      limited.options
    ).catch((caught: unknown) => caught);
    expect(meetEventRoomErrorCode(error)).toBe('rate_limited');
    expect((error as InternalApiError).retryAfter).toBe(42);
  });

  it('shares the short link, falling back to the join URL', () => {
    const joinUrl = 'https://tuturuuu.com/meet/e/edufest-meet';
    expect(
      meetEventRoomShareUrl({ joinUrl, shortUrl: 'https://ttr.gg/edufest' })
    ).toBe('https://ttr.gg/edufest');
    expect(meetEventRoomShareUrl({ joinUrl, shortUrl: ' ' })).toBe(joinUrl);
    expect(meetEventRoomShareUrl({ joinUrl })).toBe(joinUrl);
  });
});
