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
    'example.workers.dev',
    'example.pages.dev',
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

  it('allows external hostnames containing a platform hostname as text', async () => {
    await expect(
      resolvePublicUrlRecords(
        new URL('https://tuturuuu.com.example.org'),
        { ...validation, blockPlatformHosts: true },
        async () => records
      )
    ).resolves.toEqual(records);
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
