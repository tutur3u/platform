import { describe, expect, it, vi } from 'vitest';
import {
  EXTERNAL_APP_LOGO_MAX_BYTES,
  EXTERNAL_APP_LOGO_TIMEOUT_MS,
  fetchExternalAppLogo,
} from './external-app-logo';

const pngBytes = new Uint8Array([137, 80, 78, 71]);

describe('external app logo destination regressions', () => {
  it.each([
    // Private, loopback, link-local, unspecified IPv4 & non-canonical forms
    'https://0.0.0.0/logo.png',
    'https://10.0.0.1/logo.png',
    'https://100.64.0.1/logo.png',
    'https://127.0.0.1/logo.png',
    'https://169.254.169.254/latest/meta-data/',
    'https://172.16.0.1/logo.png',
    'https://192.168.1.1/logo.png',
    'https://2130706433/logo.png',
    'https://0x7f000001/logo.png',
    'https://0177.0.0.1/logo.png',
    'https://127.1/logo.png',
    'https://0/logo.png',
    'https://93.184.216.34/logo.png',
    // IPv6 literals (loopback, unspecified, link-local, mapped, public)
    'https://[::]/logo.png',
    'https://[::1]/logo.png',
    'https://[0:0:0:0:0:0:0:1]/logo.png',
    'https://[fe80::1]/logo.png',
    'https://[fc00::1]/logo.png',
    'https://[::ffff:127.0.0.1]/logo.png',
    'https://[::ffff:7f00:1]/logo.png',
    'https://[2606:4700:4700::1111]/logo.png',
    // Local hostnames (with and without trailing dots)
    'https://localhost/logo.png',
    'https://LOCALHOST/logo.png',
    'https://localhost./logo.png',
    'https://sub.localhost/logo.png',
    'https://sub.localhost./logo.png',
    'https://printer.local/logo.png',
    'https://printer.local./logo.png',
    'https://metadata.google.internal/logo.png',
    'https://metadata.google.internal./logo.png',
    'https://router.home.arpa/logo.png',
    'https://nas.lan/logo.png',
    'https://nas.localdomain./logo.png',
    'https://intranet/logo.png',
    // Credentials
    'https://user:pass@cdn.example.net/logo.png',
    'https://user@cdn.example.net/logo.png',
    'https://:pass@cdn.example.net/logo.png',
    // Non-HTTPS schemes and scheme casing
    'http://cdn.example.net/logo.png',
    'HTTP://cdn.example.net/logo.png',
    'file:///etc/passwd',
    'ftp://cdn.example.net/logo.png',
    'gopher://127.0.0.1:70/_1',
    'data:image/png;base64,iVBORw0KGgo=',
    'javascript:alert(1)',
  ])('refuses %s before calling fetch', async (url) => {
    const fetchSpy = vi.fn(
      async () =>
        new Response(pngBytes, { headers: { 'content-type': 'image/png' } })
    ) as unknown as typeof fetch;

    await expect(fetchExternalAppLogo(url, fetchSpy)).resolves.toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each([301, 302, 303, 307, 308])(
    'refuses HTTP %s redirect without following',
    async (status) => {
      const fetchSpy = vi.fn(
        async () =>
          new Response(null, {
            status,
            headers: { location: 'http://169.254.169.254/latest/meta-data/' },
          })
      ) as unknown as typeof fetch;

      await expect(
        fetchExternalAppLogo('https://cdn.example.net/logo.png', fetchSpy)
      ).resolves.toBeNull();
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://cdn.example.net/logo.png',
        expect.objectContaining({ redirect: 'manual' })
      );
    }
  );

  it('cancels oversized streamed logos and enforces timeout signal', async () => {
    const cancel = vi.fn().mockResolvedValue(undefined);
    let reads = 0;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          reads += 1;
          if (reads <= 4) {
            controller.enqueue(new Uint8Array(EXTERNAL_APP_LOGO_MAX_BYTES + 1));
          } else {
            controller.close();
          }
        },
        cancel,
      },
      { highWaterMark: 0 }
    );
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout');
    const fetchSpy = vi.fn(
      async () =>
        new Response(body, { headers: { 'content-type': 'image/png' } })
    ) as unknown as typeof fetch;

    await expect(
      fetchExternalAppLogo('https://cdn.example.net/big.png', fetchSpy)
    ).resolves.toBeNull();
    expect(timeoutSpy).toHaveBeenCalledWith(EXTERNAL_APP_LOGO_TIMEOUT_MS);
    expect(reads).toBe(1);
    expect(cancel).toHaveBeenCalledTimes(1);
    timeoutSpy.mockRestore();
  });

  it.each([
    ['HTTPS://CDN.EXAMPLE.NET/logo.png', 'https://cdn.example.net/logo.png'],
    [
      'https://cdn.example.net:443/logo.png',
      'https://cdn.example.net/logo.png',
    ],
    [
      'https://bücher.example/logo.png',
      'https://xn--bcher-kva.example/logo.png',
    ],
  ] as const)(
    'allows legitimate public HTTPS logo URL %s',
    async (input, expectedNormalized) => {
      const fetchSpy = vi.fn(
        async () =>
          new Response(pngBytes, { headers: { 'content-type': 'image/png' } })
      ) as unknown as typeof fetch;

      const logo = await fetchExternalAppLogo(input, fetchSpy);
      expect(logo).toEqual({ body: pngBytes, contentType: 'image/png' });
      expect(fetchSpy).toHaveBeenCalledWith(
        expectedNormalized,
        expect.objectContaining({
          redirect: 'manual',
          signal: expect.any(AbortSignal),
        })
      );
    }
  );
});
