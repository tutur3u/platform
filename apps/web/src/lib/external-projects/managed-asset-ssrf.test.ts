import type { Dispatcher } from 'undici';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  fetchManagedAsset,
  type ManagedAssetFetchDependencies,
} from './managed-asset-import';
import {
  isPrivateNetworkAddress,
  resolveSafeManagedAssetAddress,
} from './managed-asset-url-policy';

function createDispatcherSpy() {
  const destroy = vi.fn().mockResolvedValue(undefined);
  const createDispatcher = vi.fn(
    () => ({ destroy }) as unknown as Dispatcher
  ) as unknown as NonNullable<
    ManagedAssetFetchDependencies['createDispatcher']
  >;
  return { createDispatcher, destroy };
}

describe('managed asset import destination regressions', () => {
  it.each([
    '0.0.0.0',
    '10.0.0.1',
    '100.64.0.1',
    '127.0.0.1',
    '169.254.169.254',
    '172.16.0.1',
    '192.0.2.1',
    '192.88.99.1',
    '192.168.1.1',
    '198.18.0.1',
    '198.51.100.1',
    '203.0.113.1',
    '224.0.0.1',
    '2130706433',
    '0x7f000001',
    '0177.0.0.1',
    '127.1',
    '::',
    '[::]',
    '0:0:0:0:0:0:0:0',
    '::1',
    '[::1]',
    '0:0:0:0:0:0:0:1',
    'fc00::1',
    'fd12::1',
    'fe80::1',
    'fe80::1%eth0',
    '::1%lo0',
    'fec0::1',
    'ff02::1',
    '100::1',
    '2001:db8::1',
    '2001:0db8::1',
    '2002:7f00:1::',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '0:0:0:0:0:ffff:127.0.0.1',
    '0000:0000:0000:0000:0000:ffff:7f00:0001',
    '::127.0.0.1',
    '::7f00:1',
    '64:ff9b::127.0.0.1',
    '64:ff9b::7f00:1',
    '64:ff9b:1::1',
  ])('classifies non-public address %s as private/reserved', (address) => {
    expect(isPrivateNetworkAddress(address)).toBe(true);
  });

  it.each([
    'https://tuturuuu.com/pricing',
    'file:///etc/passwd',
    'ftp://assets.example.com/a.png',
    'gopher://127.0.0.1:70/_1',
    'data:image/png;base64,AAAA',
    'javascript:alert(1)',
    'https://user:pass@assets.example.com/a.png',
    'https://user@assets.example.com/a.png',
    'https://assets.example.com:0/a.png',
    'http://localhost/a.png',
    'http://localhost./a.png',
    'http://sub.localhost./a.png',
    'http://printer.local./a.png',
    'http://metadata.google.internal/a.png',
    'http://metadata.google.internal./a.png',
    'http://localhost.localdomain/a.png',
    'http://router.home.arpa/a.png',
    'http://127.0.0.1/a.png',
    'http://2130706433/a.png',
    'http://0x7f000001/a.png',
    'http://0177.0.0.1/a.png',
    'http://127.1/a.png',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/a.png',
    'http://[::7f00:1]/a.png',
    'http://[64:ff9b::7f00:1]/a.png',
    'http://[ff02::1]/a.png',
  ])('refuses %s before DNS resolution', async (input) => {
    const resolveHost = vi.fn(async () => [{ address: '1.1.1.1', family: 4 }]);
    await expect(
      resolveSafeManagedAssetAddress(new URL(input), resolveHost)
    ).rejects.toThrow();
    expect(resolveHost).not.toHaveBeenCalled();
  });

  it.each([
    '127.0.0.1',
    '169.254.169.254',
    '10.0.0.1',
    '0:0:0:0:0:0:0:1',
    '0:0:0:0:0:ffff:127.0.0.1',
    'fe80::1%eth0',
    'ff02::1',
    'fec0::1',
    '64:ff9b::7f00:1',
  ])('refuses DNS resolution returning non-public address %s', async (ip) => {
    const resolveHost = vi.fn(async () => [
      { address: '1.1.1.1', family: 4 },
      { address: ip, family: ip.includes(':') ? 6 : 4 },
    ]);
    await expect(
      resolveSafeManagedAssetAddress(
        new URL('https://assets.example.com/a.png'),
        resolveHost
      )
    ).rejects.toThrow('private or reserved');
  });

  it.each([
    ['HTTP://ASSETS.EXAMPLE.COM/a.png', 'assets.example.com', '1.1.1.1', 4],
    [
      'HTTPS://ASSETS.EXAMPLE.COM:443/a.png',
      'assets.example.com',
      '2606:4700:4700::1111',
      6,
    ],
    ['https://bücher.example/a.png', 'xn--bcher-kva.example', '1.1.1.1', 4],
    [
      'https://assets.example.com:8443/a.png',
      'assets.example.com',
      '1.1.1.1',
      4,
    ],
  ] as const)(
    'allows legitimate public URL %s',
    async (input, expectedHost, address, family) => {
      const resolveHost = vi.fn(async () => [{ address, family }]);
      const resolved = await resolveSafeManagedAssetAddress(
        new URL(input),
        resolveHost
      );
      expect(resolveHost).toHaveBeenCalledWith(expectedHost);
      expect(resolved).toEqual({ address, family });
    }
  );

  it.each([
    'http://127.0.0.1/secret.png',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/secret.png',
    'http://[::7f00:1]/secret.png',
    'http://localhost./secret.png',
    'https://user:pass@cdn.example.com/secret.png',
    'file:///etc/passwd',
    'https://rebind.example/secret.png',
  ])('refuses redirect hop to %s without fetching target', async (location) => {
    const { createDispatcher, destroy } = createDispatcherSpy();
    const resolveHost = vi.fn(async (hostname: string) =>
      hostname === 'rebind.example'
        ? [{ address: '10.0.0.5', family: 4 }]
        : [{ address: '1.1.1.1', family: 4 }]
    );
    const cancel = vi.fn();
    const fetchImpl = vi.fn(
      async () =>
        new Response(new ReadableStream({ cancel }), {
          headers: { location },
          status: 302,
        })
    );

    await expect(
      fetchManagedAsset('https://cdn.example.com/start.png', {
        createDispatcher,
        fetchImpl,
        resolveHost,
      })
    ).rejects.toThrow();

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(cancel).toHaveBeenCalledOnce();
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('enforces redirect limit, 25 MiB size limit, timeout signal, and allows public downloads', async () => {
    const { createDispatcher, destroy } = createDispatcherSpy();
    const resolveHost = vi.fn(async () => [{ address: '1.1.1.1', family: 4 }]);

    // Declared size > 25 MiB rejected without reading body
    await expect(
      fetchManagedAsset('https://cdn.example.com/huge.png', {
        createDispatcher,
        fetchImpl: vi.fn(
          async () =>
            new Response('tiny', {
              headers: {
                'content-length': String(25 * 1024 * 1024 + 1),
                'content-type': 'image/png',
              },
            })
        ),
        resolveHost,
      })
    ).rejects.toThrow('25 MiB');

    // Streamed size > 25 MiB cancels stream
    const cancel = vi.fn().mockResolvedValue(undefined);
    let sent = false;
    const oversized = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          if (!sent) {
            sent = true;
            controller.enqueue(new Uint8Array(25 * 1024 * 1024 + 1));
          } else {
            controller.close();
          }
        },
        cancel,
      },
      { highWaterMark: 0 }
    );
    await expect(
      fetchManagedAsset('https://cdn.example.com/stream.png', {
        createDispatcher,
        fetchImpl: vi.fn(
          async () =>
            new Response(oversized, {
              headers: { 'content-type': 'image/png' },
            })
        ),
        resolveHost,
      })
    ).rejects.toThrow('25 MiB');
    expect(cancel).toHaveBeenCalledTimes(1);

    // Legitimate public image passes with manual redirect & 15s timeout signal
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout');
    const result = await fetchManagedAsset('https://cdn.example.com/ok.png', {
      createDispatcher,
      fetchImpl: vi.fn(async (_url, init) => {
        expect(init.redirect).toBe('manual');
        expect(init.signal).toBeInstanceOf(AbortSignal);
        return new Response(new Uint8Array([1, 2, 3]), {
          headers: { 'content-type': 'image/png' },
        });
      }),
      resolveHost,
    });
    expect(timeoutSpy).toHaveBeenCalledWith(15_000);
    expect([...result.buffer]).toEqual([1, 2, 3]);
    expect(destroy).toHaveBeenCalledTimes(3);
    timeoutSpy.mockRestore();
  });
});
