import { Agent } from 'undici';
import { describe, expect, it, vi } from 'vitest';
import {
  fetchMetadataText,
  isGlobalMetadataAddress,
  METADATA_MAX_BYTES,
  type MetadataNetwork,
} from './metadata-network';

vi.mock('server-only', () => ({}));

function createMockNetwork(response = Response.json({ ok: true })) {
  const agent = new Agent();
  const network: MetadataNetwork = {
    resolve: vi.fn(async () => [{ address: '93.184.216.34', family: 4 }]),
    dispatcher: vi.fn(() => agent),
    fetch: vi.fn(async () => response),
    timeoutMs: 100,
  };
  return network;
}

describe('cite metadata fetcher destination regressions', () => {
  it.each([
    // Non-allowlisted public & local hostnames, trailing dot, IDN homograph
    'https://example.com/paper',
    'https://localhost/paper',
    'https://localhost./paper',
    'https://api.crossref.org./works/10.5555/test',
    'https://api.crossref.org.evil.example/works/10.5555/test',
    'https://аpi.crossref.org/works/10.5555/test',
    'https://bücher.example/paper',
    // Private, loopback, link-local, unspecified IPv4 & non-canonical forms
    'https://0.0.0.0/',
    'https://10.0.0.1/',
    'https://127.0.0.1/',
    'https://169.254.169.254/latest/meta-data/',
    'https://172.16.0.1/',
    'https://192.168.1.1/',
    'https://2130706433/',
    'https://0x7f000001/',
    'https://0177.0.0.1/',
    'https://127.1/',
    'https://0/',
    // IPv6 and IPv4-mapped literals
    'https://[::]/',
    'https://[::1]/',
    'https://[0:0:0:0:0:0:0:1]/',
    'https://[::ffff:7f00:1]/',
    'https://[64:ff9b::7f00:1]/',
    // Credentials
    'https://user:pass@api.crossref.org/works/10.5555/test',
    'https://user@api.crossref.org/works/10.5555/test',
    'https://:pass@api.crossref.org/works/10.5555/test',
    // Non-HTTPS schemes and scheme casing
    'http://api.crossref.org/works/10.5555/test',
    'HTTP://api.crossref.org/works/10.5555/test',
    'file:///etc/passwd',
    'ftp://api.crossref.org/works/10.5555/test',
    'gopher://127.0.0.1:70/_1',
    'javascript:alert(1)',
    // Explicit non-default ports
    'https://api.crossref.org:80/works/10.5555/test',
    'https://api.crossref.org:22/works/10.5555/test',
    'https://api.crossref.org:8443/works/10.5555/test',
    'https://api.crossref.org:0/works/10.5555/test',
  ])('refuses %s before DNS resolution or fetch', async (input) => {
    const network = createMockNetwork();
    await expect(
      fetchMetadataText(new URL(input), 'json', network)
    ).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });

    expect(network.resolve).not.toHaveBeenCalled();
    expect(network.dispatcher).not.toHaveBeenCalled();
    expect(network.fetch).not.toHaveBeenCalled();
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
    '::1',
    '0:0:0:0:0:0:0:1',
    '0:0:0:0:0:ffff:127.0.0.1',
    '::ffff:127.0.0.1',
    'fe80::1%eth0',
    '64:ff9b::7f00:1',
    '2606:4700:4700::1111',
  ])('refuses DNS resolution returning %s before fetch', async (address) => {
    expect(isGlobalMetadataAddress(address)).toBe(false);
    const network = createMockNetwork();
    network.resolve = vi.fn(async () => [
      { address: '93.184.216.34', family: 4 },
      { address, family: address.includes(':') ? 6 : 4 },
    ]);

    await expect(
      fetchMetadataText(
        new URL('https://api.crossref.org/works/10.5555/test'),
        'json',
        network
      )
    ).rejects.toMatchObject({ code: 'UPSTREAM_ERROR', status: 502 });
    expect(network.dispatcher).not.toHaveBeenCalled();
    expect(network.fetch).not.toHaveBeenCalled();
  });

  it.each([301, 302, 303, 307, 308])(
    'refuses HTTP %s redirect without following destination',
    async (status) => {
      const network = createMockNetwork(
        new Response(null, {
          status,
          headers: { location: 'http://127.0.0.1/secret' },
        })
      );
      await expect(
        fetchMetadataText(
          new URL('https://api.crossref.org/works/10.5555/test'),
          'json',
          network
        )
      ).rejects.toMatchObject({ code: 'UPSTREAM_ERROR', status: 502 });
      expect(network.fetch).toHaveBeenCalledTimes(1);
    }
  );

  it.each([
    [
      'HTTPS://API.CROSSREF.ORG/works/10.5555/test',
      'json',
      'application/json',
      '{}',
    ],
    [
      'https://api.crossref.org:443/works/10.5555/test',
      'json',
      'application/json',
      '{}',
    ],
    [
      'https://arxiv.org/abs/2401.00001',
      'html',
      'text/html',
      '<title>Paper</title>',
    ],
    [
      'https://en.wikipedia.org/wiki/Test',
      'html',
      'text/html',
      '<title>Wiki</title>',
    ],
  ] as const)(
    'allows legitimate allowlisted public URL %s',
    async (input, kind, contentType, payload) => {
      const network = createMockNetwork(
        new Response(payload, { headers: { 'content-type': contentType } })
      );
      const body = await fetchMetadataText(new URL(input), kind, network);
      expect(body).toBe(payload);
      expect(METADATA_MAX_BYTES).toBe(256 * 1024);
    }
  );
});
