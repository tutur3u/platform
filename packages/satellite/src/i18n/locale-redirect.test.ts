import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { permanentLocaleRedirect } from './locale-redirect';
import { satelliteLocalePrefix } from './locales';

const redirect = (location: string, status = 307) =>
  new Response(null, {
    status,
    headers: { location, 'set-cookie': 'NEXT_LOCALE=en; Path=/' },
  });

describe('satellite locale URLs', () => {
  it('never prefixes satellite paths with a locale', () => {
    expect(satelliteLocalePrefix).toBe('never');
  });

  it.each([
    [
      'https://docs.tuturuuu.com/en/personal?source=sidebar-apps',
      'https://docs.tuturuuu.com/personal?source=sidebar-apps',
    ],
    [
      'https://docs.tuturuuu.com/vi/personal/doc-1',
      'https://docs.tuturuuu.com/personal/doc-1',
    ],
    ['https://docs.tuturuuu.com/en', 'https://docs.tuturuuu.com/'],
  ])('makes the unprefixing redirect of %s permanent', (from, to) => {
    const response = permanentLocaleRedirect(
      new NextRequest(from),
      redirect(to)
    );
    expect(response.status).toBe(308);
    expect(response.headers.get('location')).toBe(to);
    expect(response.headers.get('set-cookie')).toContain('NEXT_LOCALE=en');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });

  it('writes the resolved target for a relative location', () => {
    const response = permanentLocaleRedirect(
      new NextRequest('https://docs.tuturuuu.com/en/personal'),
      redirect('/personal')
    );
    expect(response.status).toBe(308);
    expect(response.headers.get('location')).toBe(
      'https://docs.tuturuuu.com/personal'
    );
  });

  it('keeps the mounted base path', () => {
    const request = new NextRequest('https://tuturuuu.com/docs/en/personal');
    Object.defineProperty(request.nextUrl, 'basePath', { value: '/docs' });
    Object.defineProperty(request.nextUrl, 'pathname', {
      value: '/en/personal',
    });
    const response = permanentLocaleRedirect(
      request,
      redirect('https://tuturuuu.com/docs/personal')
    );
    expect(response.status).toBe(308);
    expect(response.headers.get('location')).toBe(
      'https://tuturuuu.com/docs/personal'
    );
  });

  it('upgrades the mounted locale root to the mount root', () => {
    const request = new NextRequest('https://tuturuuu.com/docs/en');
    Object.defineProperty(request.nextUrl, 'basePath', { value: '/docs' });
    Object.defineProperty(request.nextUrl, 'pathname', { value: '/en' });
    const response = permanentLocaleRedirect(
      request,
      redirect('https://tuturuuu.com/docs')
    );
    expect(response.status).toBe(308);
    expect(response.headers.get('location')).toBe('https://tuturuuu.com/docs');
  });

  it('never upgrades a redirect that leaves the origin or carries extras', () => {
    const request = new NextRequest('https://docs.tuturuuu.com/en/personal');
    const cases = [
      redirect('//evil.example/personal'),
      redirect('/\\evil.example/personal'),
      redirect('///evil.example/personal'),
      redirect('http://docs.tuturuuu.com/personal'),
      redirect('https://user:pass@docs.tuturuuu.com/personal'),
      redirect('https://docs.tuturuuu.com/personal#frag'),
      redirect('https://docs.tuturuuu.com/%2F%2Fevil.example'),
    ];
    for (const response of cases)
      expect(permanentLocaleRedirect(request, response)).toBe(response);
    const encoded = redirect('https://docs.tuturuuu.com/%2F%2Fevil.example');
    expect(
      permanentLocaleRedirect(
        new NextRequest('https://docs.tuturuuu.com/en//evil.example'),
        encoded
      )
    ).toBe(encoded);
  });

  it('compares trailing slashes in time linear in the path', () => {
    const trailing = permanentLocaleRedirect(
      new NextRequest('https://docs.tuturuuu.com/en/personal/'),
      redirect('https://docs.tuturuuu.com/personal')
    );
    expect(trailing.status).toBe(308);

    const request = new NextRequest(
      `https://docs.tuturuuu.com/en/${'/'.repeat(30_000)}a`
    );
    const response = redirect('https://docs.tuturuuu.com/a');
    const started = performance.now();
    expect(permanentLocaleRedirect(request, response)).toBe(response);
    expect(performance.now() - started).toBeLessThan(50);
  });

  it('leaves every other response alone', () => {
    const request = new NextRequest('https://docs.tuturuuu.com/en/personal');
    const cases = [
      redirect('https://tuturuuu.com/login'),
      redirect('https://docs.tuturuuu.com/en/other'),
      redirect('https://docs.tuturuuu.com/personal?x=1'),
      redirect('https://docs.tuturuuu.com/personal', 308),
      new Response(null, { status: 200 }),
    ];
    for (const response of cases)
      expect(permanentLocaleRedirect(request, response)).toBe(response);
    const unprefixed = redirect('https://docs.tuturuuu.com/login');
    expect(
      permanentLocaleRedirect(
        new NextRequest('https://docs.tuturuuu.com/personal'),
        unprefixed
      )
    ).toBe(unprefixed);
  });
});
