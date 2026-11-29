import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  lookup: vi.fn(),
  undiciFetch: vi.fn(),
}));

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

import {
  assertSafeExternalChatUrl,
  ExternalChatUrlPolicyError,
  isBlockedExternalChatAddress,
  safeExternalChatFetch,
} from './safe-control-request';

describe('external chat control destination regressions', () => {
  beforeEach(() => {
    mocks.lookup.mockReset();
    mocks.undiciFetch.mockReset();
  });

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
    '::',
    '0:0:0:0:0:0:0:0',
    '::1',
    '0:0:0:0:0:0:0:1',
    'fc00::1',
    'fd12::1',
    'fe80::1',
    'fe80::1%eth0',
    '2606:4700:4700::1111%eth0',
    'fec0::1',
    'ff02::1',
    '100::1',
    '2001:db8::1',
    '2001:0db8::1',
    '2001:0::1',
    '2002:7f00:1::',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '0:0:0:0:0:ffff:127.0.0.1',
    '0000:0000:0000:0000:0000:ffff:7f00:0001',
    '::127.0.0.1',
    '::7f00:1',
    '64:ff9b::127.0.0.1',
    '64:ff9b::7f00:1',
    '64:ff9b:1::808:808',
  ])('blocks non-public address %s', (address) => {
    expect(isBlockedExternalChatAddress(address)).toBe(true);
  });

  it.each([
    // Non-HTTPS and scheme casing
    'http://bridge.example.com/control',
    'HTTP://bridge.example.com/control',
    'file:///etc/passwd',
    'ftp://bridge.example.com/control',
    'gopher://127.0.0.1:70/_1',
    'javascript:alert(1)',
    // Credentials and port 0
    'https://user:pass@bridge.example.com/control',
    'https://user@bridge.example.com/control',
    'https://bridge.example.com:0/control',
    // IP literals (canonical, non-canonical, IPv6, mapped)
    'https://127.0.0.1/control',
    'https://2130706433/control',
    'https://0x7f000001/control',
    'https://0177.0.0.1/control',
    'https://127.1/control',
    'https://169.254.169.254/latest/meta-data/',
    'https://93.184.216.34/control',
    'https://[::1]/control',
    'https://[::ffff:7f00:1]/control',
    'https://[2606:4700:4700::1111]/control',
    // Local hostnames (including trailing dots)
    'https://localhost/control',
    'https://localhost./control',
    'https://sub.localhost/control',
    'https://sub.localhost./control',
    'https://printer.local/control',
    'https://printer.local./control',
    'https://metadata.google.internal/control',
    'https://metadata.google.internal./control',
    'https://localhost.localdomain./control',
    'https://router.home.arpa/control',
  ])('refuses %s before DNS resolution or fetch', async (input) => {
    mocks.lookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
    await expect(assertSafeExternalChatUrl(input)).rejects.toBeInstanceOf(
      ExternalChatUrlPolicyError
    );
    expect(mocks.lookup).not.toHaveBeenCalled();
    expect(mocks.undiciFetch).not.toHaveBeenCalled();
  });

  it.each([
    '127.0.0.1',
    '169.254.169.254',
    '10.0.0.1',
    '0:0:0:0:0:0:0:1',
    '0:0:0:0:0:ffff:127.0.0.1',
    'fe80::1%eth0',
    'fec0::1',
    'ff02::1',
    '2001:0db8::1',
  ])(
    'refuses DNS resolution returning non-public address %s before fetch',
    async (ip) => {
      mocks.lookup.mockResolvedValue([
        { address: '93.184.216.34', family: 4 },
        { address: ip, family: ip.includes(':') ? 6 : 4 },
      ]);
      await expect(
        safeExternalChatFetch('https://bridge.example.com/control', {
          method: 'POST',
        })
      ).rejects.toBeInstanceOf(ExternalChatUrlPolicyError);
      expect(mocks.undiciFetch).not.toHaveBeenCalled();
    }
  );

  it('refuses redirects via redirect:error, caps 1 MiB response bodies, and allows legitimate public URLs', async () => {
    mocks.lookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);

    // Oversized declared response rejected
    const cancelDeclared = vi.fn().mockResolvedValue(undefined);
    const declaredStream = new ReadableStream<Uint8Array>({
      cancel: cancelDeclared,
    });
    mocks.undiciFetch.mockResolvedValueOnce(
      new Response(declaredStream, {
        headers: { 'content-length': String(1024 * 1024 + 1) },
      })
    );
    await expect(
      safeExternalChatFetch('https://bridge.example.com/control', {
        method: 'POST',
      })
    ).rejects.toThrow('too large');
    expect(cancelDeclared).toHaveBeenCalledTimes(1);

    // Oversized streamed response without content-length cancels stream
    const cancelStream = vi.fn().mockResolvedValue(undefined);
    let pulled = false;
    const oversizedStream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          if (!pulled) {
            pulled = true;
            controller.enqueue(new Uint8Array(1024 * 1024 + 1));
          } else {
            controller.close();
          }
        },
        cancel: cancelStream,
      },
      { highWaterMark: 0 }
    );
    mocks.undiciFetch.mockResolvedValueOnce(new Response(oversizedStream));
    await expect(
      safeExternalChatFetch('https://bridge.example.com/control', {
        method: 'POST',
      })
    ).rejects.toThrow('too large');
    expect(cancelStream).toHaveBeenCalledTimes(1);

    mocks.undiciFetch.mockResolvedValueOnce(
      new Response(null, {
        status: 307,
        headers: { location: '/must-not-follow' },
      })
    );
    await expect(
      safeExternalChatFetch('https://bridge.example.com/control')
    ).rejects.toMatchObject({
      message: 'fetch failed',
      cause: { message: 'unexpected redirect' },
    });
    expect(mocks.undiciFetch).toHaveBeenCalledTimes(3);

    // Legitimate public HTTPS, scheme casing, IDN, explicit port
    for (const [input, expectedHost] of [
      ['HTTPS://Bridge.Example.COM/control', 'bridge.example.com'],
      ['https://bücher.example:8443/control', 'xn--bcher-kva.example'],
    ] as const) {
      mocks.undiciFetch.mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), { status: 200 })
      );
      const signal = AbortSignal.timeout(5_000);
      const response = await safeExternalChatFetch(input, {
        method: 'POST',
        signal,
      });
      expect(response.status).toBe(200);
      expect(mocks.lookup).toHaveBeenCalledWith(expectedHost, {
        all: true,
        verbatim: true,
      });
      const lastInit = mocks.undiciFetch.mock.calls.at(-1)?.[1] as {
        redirect?: string;
        signal?: AbortSignal;
      };
      expect(lastInit?.redirect).toBe('error');
      expect(lastInit?.signal).toBe(signal);
    }
  });
});
