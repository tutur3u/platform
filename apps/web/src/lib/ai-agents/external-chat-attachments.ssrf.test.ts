import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  lookup: vi.fn(),
  undiciFetch: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/storage-core/workspace-storage-provider', () => ({
  uploadWorkspaceStorageFileDirect: vi.fn(),
}));
vi.mock('@tuturuuu/utils/public-fetch/server', () =>
  vi.importActual('../../../../../packages/utils/src/public-fetch/server')
);
vi.mock('node:dns/promises', () => ({
  lookup: (...args: unknown[]) => mocks.lookup(...args),
}));
vi.mock('undici', async (importOriginal) => {
  const actual = await importOriginal<typeof import('undici')>();
  return {
    ...actual,
    fetch: (...args: unknown[]) => mocks.undiciFetch(...args),
  };
});

import { readAttachmentBytes } from './external-chat-attachments';

describe('external chat attachment destination regressions', () => {
  const globalFetchSpy = vi.fn<typeof fetch>();

  beforeEach(() => {
    mocks.lookup.mockReset();
    mocks.undiciFetch.mockReset();
    globalFetchSpy.mockReset();
    globalFetchSpy.mockResolvedValue(new Response(new Uint8Array([1, 2, 3])));
    mocks.undiciFetch.mockResolvedValue(
      new Response(new Uint8Array([1, 2, 3]))
    );
    vi.stubGlobal('fetch', globalFetchSpy);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([
    'https://tuturuuu.com/pricing',
    // Private, loopback, link-local, unspecified IPv4
    'http://0.0.0.0/file.bin',
    'http://10.0.0.1/file.bin',
    'http://100.64.0.1/file.bin',
    'http://127.0.0.1/file.bin',
    'http://169.254.169.254/latest/meta-data/',
    'http://172.16.0.1/file.bin',
    'http://192.168.1.1/file.bin',
    'http://224.0.0.1/file.bin',
    // Non-canonical numeric IPv4 forms
    'http://2130706433/file.bin',
    'http://0x7f000001/file.bin',
    'http://0177.0.0.1/file.bin',
    'http://127.1/file.bin',
    'http://0/file.bin',
    // IPv6 loopback, unspecified, link-local, ULA, multicast, mapped, NAT64
    'http://[::]/file.bin',
    'http://[::1]/file.bin',
    'http://[0:0:0:0:0:0:0:1]/file.bin',
    'http://[fc00::1]/file.bin',
    'http://[fe80::1]/file.bin',
    'http://[fec0::1]/file.bin',
    'http://[ff02::1]/file.bin',
    'http://[100::1]/file.bin',
    'http://[2001:db8::1]/file.bin',
    'http://[2002:7f00:1::]/file.bin',
    'http://[::ffff:127.0.0.1]/file.bin',
    'http://[::ffff:7f00:1]/file.bin',
    'http://[::7f00:1]/file.bin',
    'http://[64:ff9b::7f00:1]/file.bin',
    'http://[64:ff9b:1::1]/file.bin',
    // Local hostnames (including trailing dots)
    'http://localhost/file.bin',
    'http://localhost./file.bin',
    'http://sub.localhost./file.bin',
    'http://printer.local./file.bin',
    'http://metadata.google.internal./file.bin',
    'http://router.home.arpa/file.bin',
    // Credentials, non-http(s) schemes, port 0
    'https://user:pass@cdn.example.com/file.bin',
    'https://user@cdn.example.com/file.bin',
    'file:///etc/passwd',
    'ftp://cdn.example.com/file.bin',
    'gopher://127.0.0.1:70/_1',
    'data:application/octet-stream;base64,AAAA',
    'javascript:alert(1)',
    'https://cdn.example.com:0/file.bin',
  ])('refuses %s before DNS or network fetch', async (url) => {
    mocks.lookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
    await expect(readAttachmentBytes({ type: 'file', url })).rejects.toThrow();
    expect(mocks.lookup).not.toHaveBeenCalled();
    expect(mocks.undiciFetch).not.toHaveBeenCalled();
    expect(globalFetchSpy).not.toHaveBeenCalled();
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
        readAttachmentBytes({
          type: 'file',
          url: 'https://cdn.example.com/file.bin',
        })
      ).rejects.toThrow();
      expect(mocks.undiciFetch).not.toHaveBeenCalled();
      expect(globalFetchSpy).not.toHaveBeenCalled();
    }
  );

  it.each([
    'http://127.0.0.1/secret',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/secret',
    'http://localhost./secret',
    'https://user:pass@cdn.example.com/secret',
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
      const redirectResponse = new Response(null, {
        headers: { location },
        status: 302,
      });
      mocks.undiciFetch.mockResolvedValueOnce(redirectResponse);
      globalFetchSpy.mockResolvedValueOnce(redirectResponse);

      await expect(
        readAttachmentBytes({
          type: 'file',
          url: 'https://cdn.example.com/start.bin',
        })
      ).rejects.toThrow();

      expect(
        mocks.undiciFetch.mock.calls.length + globalFetchSpy.mock.calls.length
      ).toBe(1);
    }
  );

  it('allows legitimate public URLs (scheme casing, IDN, explicit port, safe redirect)', async () => {
    mocks.lookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
    mocks.undiciFetch
      .mockResolvedValueOnce(
        new Response(null, {
          headers: { location: 'https://cdn2.example.com/final.bin' },
          status: 302,
        })
      )
      .mockResolvedValueOnce(new Response(new Uint8Array([9, 8, 7])));

    const bytes = await readAttachmentBytes({
      type: 'file',
      url: 'HTTPS://bücher.example:8443/start.bin',
    });

    expect(bytes).toEqual(new Uint8Array([9, 8, 7]));
    expect(mocks.lookup).toHaveBeenNthCalledWith(1, 'xn--bcher-kva.example', {
      all: true,
      verbatim: true,
    });
    expect(mocks.lookup).toHaveBeenNthCalledWith(2, 'cdn2.example.com', {
      all: true,
      verbatim: true,
    });
    expect(mocks.undiciFetch).toHaveBeenCalledTimes(2);
    expect(mocks.undiciFetch.mock.calls[0]?.[1]).toMatchObject({
      redirect: 'manual',
    });
  });
});
