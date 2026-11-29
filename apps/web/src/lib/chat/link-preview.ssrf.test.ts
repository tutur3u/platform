import type { Dispatcher } from 'undici';
import { describe, expect, it, vi } from 'vitest';
import {
  fetchChatLinkPreviewWithDependencies,
  isPrivatePreviewIp,
  type PreviewFetch,
  resolveSafePreviewAddress,
} from './link-preview';

vi.mock('server-only', () => ({}));

function createDispatcherSpy() {
  const close = vi.fn().mockResolvedValue(undefined);
  const createDispatcher = vi.fn(
    (record: { address: string; family: number }) =>
      ({
        address: record.address,
        close,
      }) as unknown as Dispatcher & { address: string }
  );
  return { close, createDispatcher };
}

describe('chat link preview destination regressions', () => {
  it.each([
    // Private, loopback, link-local, unspecified IPv4
    'http://0.0.0.0/',
    'http://10.0.0.1/',
    'http://100.64.0.1/',
    'http://127.0.0.1/',
    'http://169.254.169.254/latest/meta-data/',
    'http://172.16.0.1/',
    'http://192.168.1.1/',
    'http://224.0.0.1/',
    // Non-canonical numeric IPv4 forms
    'http://2130706433/',
    'http://0x7f000001/',
    'http://0177.0.0.1/',
    'http://127.1/',
    'http://0/',
    'http://2852039166/',
    // IPv6 loopback, unspecified, link-local, ULA, multicast, reserved, mapped, NAT64
    'http://[::]/',
    'http://[0:0:0:0:0:0:0:0]/',
    'http://[::1]/',
    'http://[0:0:0:0:0:0:0:1]/',
    'http://[fc00::1]/',
    'http://[fd12::1]/',
    'http://[fe80::1]/',
    'http://[fec0::1]/',
    'http://[ff02::1]/',
    'http://[100::1]/',
    'http://[2001:db8::1]/',
    'http://[2001:0db8::1]/',
    'http://[2002:7f00:1::]/',
    'http://[::ffff:127.0.0.1]/',
    'http://[::ffff:7f00:1]/',
    'http://[0:0:0:0:0:ffff:127.0.0.1]/',
    'http://[::ffff:169.254.169.254]/',
    'http://[::127.0.0.1]/',
    'http://[::7f00:1]/',
    'http://[64:ff9b::127.0.0.1]/',
    'http://[64:ff9b::7f00:1]/',
    'http://[64:ff9b:1::1]/',
    // Local hostnames (including trailing dots)
    'http://localhost/',
    'http://LOCALHOST/',
    'http://localhost./',
    'http://sub.localhost/',
    'http://sub.localhost./',
    'http://printer.local/',
    'http://printer.local./',
    'http://metadata.google.internal/',
    'http://metadata.google.internal./',
    'http://localhost.localdomain/',
    'http://router.home.arpa/',
    // Credentials
    'https://user:pass@example.com/secret',
    'https://user@example.com/secret',
    'https://:pass@example.com/secret',
    // Non-http(s) schemes and scheme casing
    'file:///etc/passwd',
    'FILE:///etc/passwd',
    'ftp://example.com/file',
    'gopher://127.0.0.1:70/_1',
    'data:text/html,<title>x</title>',
    'javascript:alert(1)',
    // Port 0 and explicit ports on private hosts
    'http://example.com:0/',
    'http://127.0.0.1:6379/',
    'http://[::1]:22/',
  ])('refuses %s before DNS resolution or network fetch', async (input) => {
    const resolveHost = vi.fn(async () => [
      { address: '93.184.216.34', family: 4 },
    ]);
    const fetchImpl: PreviewFetch = vi.fn();
    const { createDispatcher } = createDispatcherSpy();

    await expect(
      fetchChatLinkPreviewWithDependencies(input, {
        createDispatcher,
        fetchImpl,
        resolveHost,
      })
    ).rejects.toThrow();

    expect(resolveHost).not.toHaveBeenCalled();
    expect(createDispatcher).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    '0.0.0.0',
    '10.0.0.1',
    '100.64.0.1',
    '127.0.0.1',
    '169.254.169.254',
    '172.16.0.1',
    '192.168.1.1',
    '::',
    '::1',
    '0:0:0:0:0:0:0:0',
    '0:0:0:0:0:0:0:1',
    '0:0:0:0:0:ffff:127.0.0.1',
    '0000:0000:0000:0000:0000:ffff:7f00:0001',
    '::ffff:169.254.169.254',
    '::7f00:1',
    '64:ff9b::7f00:1',
    'fe80::1%eth0',
    '::1%lo0',
    'fec0::1',
    'ff02::1',
    '100::1',
    '2001:0db8::1',
    '2002:7f00:1::',
  ])('refuses DNS resolution to non-public IP %s before fetch', async (ip) => {
    expect(isPrivatePreviewIp(ip)).toBe(true);
    const resolveHost = vi.fn(async () => [
      { address: '93.184.216.34', family: 4 },
      { address: ip, family: ip.includes(':') ? 6 : 4 },
    ]);
    const fetchImpl: PreviewFetch = vi.fn();
    const { createDispatcher } = createDispatcherSpy();

    await expect(
      fetchChatLinkPreviewWithDependencies('https://example.com/article', {
        createDispatcher,
        fetchImpl,
        resolveHost,
      })
    ).rejects.toThrow('preview_url_network_forbidden');

    expect(resolveHost).toHaveBeenCalledWith('example.com');
    expect(createDispatcher).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('refuses empty DNS responses before fetch', async () => {
    const fetchImpl: PreviewFetch = vi.fn();
    const { createDispatcher } = createDispatcherSpy();
    await expect(
      fetchChatLinkPreviewWithDependencies('https://example.com/', {
        createDispatcher,
        fetchImpl,
        resolveHost: vi.fn(async () => []),
      })
    ).rejects.toThrow('preview_url_network_forbidden');
    expect(createDispatcher).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    'http://127.0.0.1/admin',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/',
    'http://[::7f00:1]/',
    'http://localhost./',
    'https://user:pass@safe.example/',
    'file:///etc/passwd',
    'https://rebind.example/private',
  ])(
    'refuses redirect hop to %s without fetching the redirect target',
    async (location) => {
      const resolveHost = vi.fn(async (hostname: string) => {
        if (hostname === 'start.example') {
          return [{ address: '93.184.216.34', family: 4 }];
        }
        if (hostname === 'rebind.example') {
          return [{ address: '10.0.0.5', family: 4 }];
        }
        return [{ address: '93.184.216.35', family: 4 }];
      });
      const fetchImpl: PreviewFetch = vi.fn(async () => {
        return new Response(null, {
          headers: { location },
          status: 302,
        });
      });
      const { close, createDispatcher } = createDispatcherSpy();

      await expect(
        fetchChatLinkPreviewWithDependencies('https://start.example/go', {
          createDispatcher,
          fetchImpl,
          resolveHost,
        })
      ).rejects.toThrow();

      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(close).toHaveBeenCalledTimes(1);
    }
  );

  it('enforces the redirect hop limit and cancels each redirect body', async () => {
    const cancel = vi.fn();
    const fetchImpl: PreviewFetch = vi.fn(
      async () =>
        new Response(new ReadableStream({ cancel }), {
          headers: { location: 'https://loop.example/next' },
          status: 302,
        })
    );
    const { createDispatcher } = createDispatcherSpy();

    await expect(
      fetchChatLinkPreviewWithDependencies('https://loop.example/start', {
        createDispatcher,
        fetchImpl,
        resolveHost: vi.fn(async () => [
          { address: '93.184.216.34', family: 4 },
        ]),
      })
    ).rejects.toThrow('preview_redirect_limit');

    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(cancel).toHaveBeenCalledTimes(3);
  });

  it('caps streamed HTML size and cancels oversized response bodies', async () => {
    const cancel = vi.fn().mockResolvedValue(undefined);
    let reads = 0;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          reads += 1;
          if (reads === 1) {
            controller.enqueue(
              new TextEncoder().encode('<title>Capped</title>')
            );
            return;
          }
          controller.enqueue(new Uint8Array(256 * 1024));
        },
        cancel,
      },
      { highWaterMark: 0 }
    );
    const fetchImpl: PreviewFetch = vi.fn(async (_url, init) => {
      expect(init.redirect).toBe('manual');
      expect(init.signal).toBeInstanceOf(AbortSignal);
      return new Response(body, {
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    });
    const { close, createDispatcher } = createDispatcherSpy();

    const preview = await fetchChatLinkPreviewWithDependencies(
      'https://example.com/large',
      {
        createDispatcher,
        fetchImpl,
        resolveHost: vi.fn(async () => [
          { address: '93.184.216.34', family: 4 },
        ]),
      }
    );

    expect(preview.title).toBe('Capped');
    expect(reads).toBe(2);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('passes timeout abort signal and closes dispatcher on timeout', async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout');
    const fetchImpl: PreviewFetch = vi.fn(async () => {
      throw new DOMException('Timed out', 'TimeoutError');
    });
    const { close, createDispatcher } = createDispatcherSpy();

    await expect(
      fetchChatLinkPreviewWithDependencies('https://example.com/slow', {
        createDispatcher,
        fetchImpl,
        resolveHost: vi.fn(async () => [
          { address: '93.184.216.34', family: 4 },
        ]),
      })
    ).rejects.toThrow('Timed out');

    expect(timeoutSpy).toHaveBeenCalledWith(3500);
    expect(close).toHaveBeenCalledTimes(1);
    timeoutSpy.mockRestore();
  });

  it.each([
    ['HTTP://EXAMPLE.COM/page', 'example.com', '93.184.216.34', 4],
    ['HtTpS://Example.Com:443/page', 'example.com', '2606:4700:4700::1111', 6],
    [
      'https://bücher.example/article',
      'xn--bcher-kva.example',
      '93.184.216.34',
      4,
    ],
    ['https://example.com:8443/article', 'example.com', '93.184.216.34', 4],
  ] as const)(
    'allows legitimate public URL %s',
    async (input, expectedHost, address, family) => {
      const resolveHost = vi.fn(async () => [{ address, family }]);
      const fetchImpl: PreviewFetch = vi.fn(
        async () =>
          new Response('<html><title>Public</title></html>', {
            headers: { 'content-type': 'text/html' },
          })
      );
      const { createDispatcher } = createDispatcherSpy();

      const result = await fetchChatLinkPreviewWithDependencies(input, {
        createDispatcher,
        fetchImpl,
        resolveHost,
      });

      expect(resolveHost).toHaveBeenCalledWith(expectedHost);
      expect(result.title).toBe('Public');
      expect(
        await resolveSafePreviewAddress(new URL(input), resolveHost)
      ).toEqual({ address, family });
    }
  );
});
