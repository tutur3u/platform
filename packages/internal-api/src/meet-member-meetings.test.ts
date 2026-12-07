import { afterEach, expect, it, vi } from 'vitest';
import * as internalApi from './index';

afterEach(() => vi.unstubAllGlobals());

it('reads one page of the caller meetings from the user-scoped endpoint', async () => {
  const fetch = vi.fn(
    async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(
        JSON.stringify({
          filter: 'past',
          meetings: [],
          page: 2,
          pageSize: 20,
          totalCount: 0,
        }),
        { headers: { 'content-type': 'application/json' } }
      )
  );
  vi.stubGlobal('fetch', fetch);

  const page = await internalApi.getMemberMeetings({
    filter: 'past',
    page: 2,
    pageSize: 20,
  });

  const url = new URL(String(fetch.mock.calls[0]?.[0]), 'https://example.test');
  expect(url.pathname).toBe('/api/v1/users/me/meetings');
  expect(Object.fromEntries(url.searchParams)).toEqual({
    filter: 'past',
    page: '2',
    pageSize: '20',
  });
  expect(page.filter).toBe('past');
});
