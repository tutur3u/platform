// @vitest-environment node

import { describe, expect, it, vi } from 'vitest';
import {
  createPinnedPublicLookup,
  fetchPublicUrl,
  resolvePublicUrlRecords,
} from './server';

const records = [
  { address: '93.184.216.34', family: 4 },
  { address: '2606:4700:4700::1111', family: 6 },
  { address: '8.8.8.8', family: 4 },
];
const validation = {
  errors: {
    scheme: 'invalid scheme',
    credentials: 'invalid credentials',
    port: 'invalid port',
    host: 'blocked host',
    dns: 'invalid DNS records',
  },
};

describe('public fetch address policy', () => {
  it('hands Node all vetted records, respecting its requested address family', () => {
    const lookup = createPinnedPublicLookup(records);
    const callback = vi.fn();

    lookup('example.com', { all: true }, callback);
    expect(callback).toHaveBeenLastCalledWith(null, records);

    lookup('example.com', { all: true, family: 4 }, callback);
    expect(callback).toHaveBeenLastCalledWith(null, [records[0], records[2]]);

    lookup('example.com', { family: 'IPv6' }, callback);
    expect(callback).toHaveBeenLastCalledWith(null, records[1]?.address, 6);
  });

  it.each([
    { address: 'not-an-ip', family: 4 },
    { address: '10.0.0.1', family: 4 },
    { address: '93.184.216.35', family: 6 },
  ])(
    'rejects the entire DNS answer when a record is invalid ($address, $family)',
    async (record) => {
      await expect(
        resolvePublicUrlRecords(
          new URL('https://example.com'),
          validation,
          async () => [...records, record]
        )
      ).rejects.toThrow('invalid DNS records');
    }
  );

  it.each([
    'TUTURUUU.com.',
    'calendar.tuturuuu.com',
    'tuturuuu-roadmap.tuturuuu-e89.workers.dev',
    'tuturuu.com',
    'app.tuturuuu.vn',
    'app.tuturuuu.dev',
  ])(
    'blocks platform hostname %s only for opted-in callers',
    async (hostname) => {
      const url = new URL(`https://${hostname}`);
      const resolveHost = vi.fn(async () => records);
      await expect(
        resolvePublicUrlRecords(
          url,
          {
            ...validation,
            blockPlatformHosts: true,
          },
          resolveHost
        )
      ).rejects.toThrow('blocked host');
      expect(resolveHost).not.toHaveBeenCalled();
      await expect(
        resolvePublicUrlRecords(url, validation, resolveHost)
      ).resolves.toEqual(records);
    }
  );

  it.each([
    'tuturuuu.com.example.org',
    'example.pages.dev',
    'example.another-account.workers.dev',
    'example.other-tuturuuu-e89.workers.dev',
  ])(
    'allows third-party hostname %s with platform blocking enabled',
    async (host) => {
      await expect(
        resolvePublicUrlRecords(
          new URL(`https://${host}`),
          { ...validation, blockPlatformHosts: true },
          async () => records
        )
      ).resolves.toEqual(records);
    }
  );

  it('strips credentials after crossing origins without changing caller headers', async () => {
    const headers = {
      AUTHORIzation: 'Bearer fixture',
      Cookie: 'session=fixture',
      'Proxy-Authorization': 'Basic fixture',
      'X-Test': 'retained',
    };
    const hops = [
      'https://example.com/start',
      'https://example.com/same',
      'https://example.com:8443/cross',
      'https://example.com/end',
    ];
    const seen: Headers[] = [];
    const fetchImpl = vi.fn(
      async (_url: URL, init: { headers: HeadersInit }) => {
        seen.push(new Headers(init.headers));
        const location = hops[seen.length];
        return location
          ? new Response(null, { status: 302, headers: { location } })
          : new Response('ok');
      }
    );
    await fetchPublicUrl(hops[0]!, {
      validation,
      headers,
      maxBytes: 32,
      maxRedirects: 3,
      timeoutMs: 500,
      dependencies: { fetchImpl, resolveHost: async () => records },
    });
    expect(fetchImpl.mock.calls.map(([url]) => url.href)).toEqual(hops);
    expect(seen.map((value) => Object.fromEntries(value))).toEqual([
      Object.fromEntries(new Headers(headers)),
      Object.fromEntries(new Headers(headers)),
      { 'x-test': 'retained' },
      { 'x-test': 'retained' },
    ]);
    expect(Object.keys(headers)).toHaveLength(4);
  });

  it('bounds time spent waiting for DNS and never dispatches after the deadline', async () => {
    const fetchImpl = vi.fn();
    const resolveHost = vi.fn(() => new Promise<typeof records>(() => {}));
    await expect(
      fetchPublicUrl('https://example.com', {
        validation,
        headers: {},
        maxBytes: 32,
        maxRedirects: 0,
        timeoutMs: 25,
        dependencies: { fetchImpl, resolveHost },
      })
    ).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(resolveHost).toHaveBeenCalledOnce();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
