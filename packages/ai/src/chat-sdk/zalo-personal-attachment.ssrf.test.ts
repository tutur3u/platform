import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const network = vi.hoisted(() => ({ fetch: vi.fn<typeof fetch>() }));

const mocks = vi.hoisted(() => ({
  lookup: vi.fn(),
}));

vi.mock('node:dns/promises', () => ({
  lookup: (...args: unknown[]) => mocks.lookup(...args),
}));

vi.mock('undici', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetch: network.fetch,
}));

import { fetchZaloPersonalAttachment } from './zalo-personal-attachment';

const userAgent = 'attachment-test-agent';

describe('fetchZaloPersonalAttachment destination regressions', () => {
  const fetchSpy = network.fetch;

  beforeEach(() => {
    mocks.lookup.mockReset();
    fetchSpy.mockReset();
    fetchSpy.mockResolvedValue(new Response(new Uint8Array([1, 2, 3])));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    'https://tuturuuu.com/pricing',
    // Private, loopback, link-local, unspecified IPv4
    'http://0.0.0.0/media.jpg',
    'http://10.0.0.1/media.jpg',
    'http://100.64.0.1/media.jpg',
    'http://127.0.0.1/media.jpg',
    'http://169.254.169.254/latest/meta-data/',
    'http://172.16.0.1/media.jpg',
    'http://192.168.1.1/media.jpg',
    'http://224.0.0.1/media.jpg',
    // Non-canonical numeric IPv4 forms
    'http://2130706433/media.jpg',
    'http://0x7f000001/media.jpg',
    'http://0177.0.0.1/media.jpg',
    'http://127.1/media.jpg',
    'http://0/media.jpg',
    // IPv6 loopback, unspecified, link-local, ULA, multicast, mapped, NAT64
    'http://[::]/media.jpg',
    'http://[::1]/media.jpg',
    'http://[0:0:0:0:0:0:0:1]/media.jpg',
    'http://[fc00::1]/media.jpg',
    'http://[fe80::1]/media.jpg',
    'http://[fec0::1]/media.jpg',
    'http://[ff02::1]/media.jpg',
    'http://[100::1]/media.jpg',
    'http://[2001:db8::1]/media.jpg',
    'http://[2002:7f00:1::]/media.jpg',
    'http://[::ffff:127.0.0.1]/media.jpg',
    'http://[::ffff:7f00:1]/media.jpg',
    'http://[::7f00:1]/media.jpg',
    'http://[64:ff9b::7f00:1]/media.jpg',
    'http://[64:ff9b:1::1]/media.jpg',
    // Local hostnames (including trailing dots)
    'http://localhost/media.jpg',
    'http://localhost./media.jpg',
    'http://sub.localhost./media.jpg',
    'http://printer.local./media.jpg',
    'http://metadata.google.internal./media.jpg',
    'http://router.home.arpa/media.jpg',
    // Credentials, non-http(s) schemes, port 0
    'https://user:pass@cdn.zalo.me/media.jpg',
    'https://user@cdn.zalo.me/media.jpg',
    'file:///etc/passwd',
    'ftp://cdn.zalo.me/media.jpg',
    'gopher://127.0.0.1:70/_1',
    'data:image/jpeg;base64,AAAA',
    'javascript:alert(1)',
    'https://cdn.zalo.me:0/media.jpg',
  ])('refuses %s before DNS or network fetch', async (url) => {
    mocks.lookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
    await expect(
      fetchZaloPersonalAttachment({ url, userAgent })
    ).rejects.toThrow();
    expect(mocks.lookup).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each([
    '0.0.0.0',
    '10.0.0.1',
    '127.0.0.1',
    '169.254.169.254',
    '192.168.1.1',
    '0:0:0:0:0:0:0:1',
    '0:0:0:0:0:ffff:127.0.0.1',
    'fe80::1%eth0',
    'ff02::1',
    'fec0::1',
    '64:ff9b::7f00:1',
  ])(
    'refuses DNS resolution returning non-public address %s before fetch',
    async (ip) => {
      mocks.lookup.mockResolvedValue([
        { address: '93.184.216.34', family: 4 },
        { address: ip, family: ip.includes(':') ? 6 : 4 },
      ]);
      await expect(
        fetchZaloPersonalAttachment({
          url: 'https://cdn.zalo.me/media.jpg',
          userAgent,
        })
      ).rejects.toThrow();
      expect(fetchSpy).not.toHaveBeenCalled();
    }
  );

  it.each([
    'http://127.0.0.1/secret',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/secret',
    'http://localhost./secret',
    'https://user:pass@cdn.zalo.me/secret',
    'file:///etc/passwd',
    'https://private-hop.example/secret',
  ])(
    'refuses redirect hop to %s without fetching redirect target',
    async (location) => {
      mocks.lookup.mockImplementation(async (hostname: string) =>
        hostname === 'private-hop.example'
          ? [{ address: '10.0.0.9', family: 4 }]
          : [{ address: '93.184.216.34', family: 4 }]
      );
      fetchSpy.mockResolvedValueOnce(
        new Response(null, { headers: { location }, status: 302 })
      );

      await expect(
        fetchZaloPersonalAttachment({
          url: 'https://cdn.zalo.me/start.jpg',
          userAgent,
        })
      ).rejects.toThrow();

      expect(fetchSpy).toHaveBeenCalledTimes(1);
    }
  );

  it('allows legitimate public URLs (scheme casing, IDN, explicit port, safe redirect)', async () => {
    mocks.lookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
    fetchSpy
      .mockResolvedValueOnce(
        new Response(null, {
          headers: { location: 'https://cdn2.zalo.me/final.jpg' },
          status: 302,
        })
      )
      .mockResolvedValueOnce(new Response(new Uint8Array([4, 5, 6])));

    const result = await fetchZaloPersonalAttachment({
      url: 'HTTPS://bücher.example:8443/start.jpg',
      userAgent,
    });

    expect([...result]).toEqual([4, 5, 6]);
    expect(mocks.lookup).toHaveBeenNthCalledWith(1, 'xn--bcher-kva.example', {
      all: true,
      verbatim: true,
    });
    expect(mocks.lookup).toHaveBeenNthCalledWith(2, 'cdn2.zalo.me', {
      all: true,
      verbatim: true,
    });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy.mock.calls[0]?.[1]).toMatchObject({
      redirect: 'manual',
    });
  });
});
