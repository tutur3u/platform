import { Response } from 'miniflare';
import { expect } from 'vitest';

export const host = 'fixture.example.com';
export const origin = `https://${host}`;

export async function fixtureResponse(request, seen) {
  const url = new URL(request.url);
  if (url.origin === 'https://cloudflare-dns.com') {
    expect(url.pathname).toBe('/dns-query');
    expect(request.headers.get('accept')).toBe('application/dns-json');
    const name = url.searchParams.get('name');
    const type = url.searchParams.get('type');
    expect(['A', 'AAAA']).toContain(type);
    seen.push(`${name}:${type}`);
    if (name === 'dns-failure.example.com')
      return new Response(null, { status: 502 });
    if (
      name === 'empty-dns.example.com' ||
      (name === 'openlibrary.org' && type === 'A')
    )
      return Response.json({ Status: 0, TC: false });
    const ipv4 = type === 'A';
    const data = ipv4
      ? '93.184.216.34'
      : name === 'private-dns.example.com' || name === 'arxiv.org'
        ? 'fd00::1'
        : name === 'invalid-dns.example.com'
          ? 'malformed'
          : '2606:4700:4700::1111';
    return Response.json({
      Status: 0,
      TC: false,
      Answer: [{ type: ipv4 ? 1 : 28, data }],
    });
  }
  seen.push(url.pathname);
  if (
    url.origin === 'https://redirect.example.com' &&
    url.pathname === '/header-final'
  ) {
    for (const name of ['authorization', 'cookie', 'proxy-authorization'])
      expect(request.headers.has(name)).toBe(false);
    return new Response(request.headers.get('x-test'));
  }
  if (
    url.origin === 'https://api.crossref.org' &&
    url.pathname === '/works/fixture'
  ) {
    expect(request.headers.get('accept')).toBe('application/json');
    expect(request.headers.get('user-agent')).toBe('Tuturuuu-Cite/1.0');
    return Response.json({ fixture: true });
  }
  if (url.origin !== origin)
    throw new Error(`Unexpected egress to ${url.origin}`);
  switch (url.pathname) {
    case '/control':
      expect(request.method).toBe('POST');
      expect(request.headers.get('x-control-signature')).toBe(
        'fixture-signature'
      );
      expect(await request.text()).toBe('signed payload');
      return new Response('control response', { status: 202 });
    case '/control-redirect':
      return Response.redirect(origin + '/must-not-fetch');
    case '/control-oversize':
      return new Response(new Uint8Array(1024 * 1024 + 1));
    case '/external':
      return new Response('external');
    case '/platform-redirect':
      return new Response(null, {
        status: 302,
        headers: { location: 'https://Calendar.Tuturuuu.com./calendar' },
      });
    case '/preview':
      expect(request.headers.get('user-agent')).toBe(
        'Tuturuuu-Chat-LinkPreview/1.0'
      );
      return new Response('redirect body', {
        status: 302,
        headers: { location: '/preview-final#ignored' },
      });
    case '/preview-final':
      return new Response('<title>Worker preview</title>', {
        headers: { 'content-type': 'text/html' },
      });
    case '/cron':
      expect(request.method).toBe('POST');
      return new Response('worker cron');
    case '/asset':
      expect(request.headers.get('accept')).toBe(
        'image/*,audio/*,video/*,application/octet-stream'
      );
      return new Response('redirect body', {
        status: 302,
        headers: { location: '/asset-final' },
      });
    case '/asset-final':
      return new Response(new Uint8Array([1, 2, 3]), {
        headers: { 'content-type': 'image/png' },
      });
    case '/zalo':
      expect(request.headers.get('user-agent')).toBe('fixture-zalo-agent');
      return new Response('zalo');
    case '/header-redirect':
      expect(request.headers.get('authorization')).toBe('Bearer fixture');
      expect(request.headers.get('cookie')).toBe('session=fixture');
      expect(request.headers.get('proxy-authorization')).toBe('Basic fixture');
      return new Response(null, {
        status: 302,
        headers: { location: 'https://redirect.example.com/header-final' },
      });
    case '/helper':
      return new Response('redirect body', {
        status: 302,
        headers: { location: '/helper-final' },
      });
    case '/helper-final':
      return new Response('bounded');
    case '/private-dns-redirect':
    case '/empty-dns-redirect':
    case '/invalid-dns-redirect':
    case '/dns-failure-redirect':
      return new Response(null, {
        status: 302,
        headers: {
          location: `https://${url.pathname.slice(1, -9)}.example.com/must-not-fetch`,
        },
      });
    case '/forbidden':
      return new Response('redirect body', {
        status: 302,
        headers: { location: 'http://127.0.0.1/' },
      });
    case '/bad-status':
      return new Response('failure body', { status: 403 });
    default:
      throw new Error(`Unexpected egress to ${url.pathname}`);
  }
}
