import { NextRequest, NextResponse } from 'next/server';
import { expect, it } from 'vitest';
import { officePageRedirect } from './locale-redirect';

function request(app: string, path: string) {
  return new NextRequest(`https://tuturuuu.com/${app}${path}`, {
    nextConfig: { basePath: `/${app}` },
  });
}

it.each(['slides', 'sheets', 'docs'])(
  'canonicalizes a legacy %s launch in one hop',
  (app) => {
    const url = `https://tuturuuu.com/${app}/internal`;
    const query = '?source=sidebar-apps&slide=3&source=share';
    const localized = NextResponse.redirect(url + query);
    localized.cookies.set('NEXT_LOCALE', 'vi');
    const response = officePageRedirect(
      request(app, '/vi/internal' + query),
      localized
    );
    expect(response?.status).toBe(308);
    expect(response?.headers.get('location')).toBe(
      url + '?slide=3&source=share'
    );
    expect(response?.headers.get('cache-control')).toBe('private, no-store');
    expect(response?.cookies.get('NEXT_LOCALE')?.value).toBe('vi');
    expect(
      officePageRedirect(
        request(app, '/internal?slide=3&source=share'),
        NextResponse.next()
      )
    ).toBeUndefined();
  }
);

it('drops old tracking without forwarding internal rewrite headers', () => {
  const response = officePageRedirect(
    request('slides', '/internal?source=sidebar-apps'),
    NextResponse.rewrite('https://tuturuuu.com/slides/en/internal')
  );
  expect(response?.headers.get('location')).toBe(
    'https://tuturuuu.com/slides/internal'
  );
  expect(response?.headers.has('x-middleware-rewrite')).toBe(false);
});

it('leaves unrelated redirects, callbacks and writes to their handlers', () => {
  expect(
    officePageRedirect(
      request('docs', '/en/internal'),
      NextResponse.redirect('https://example.org/internal')
    )
  ).toBeUndefined();
  expect(
    officePageRedirect(
      request('docs', '/verify-token?source=sidebar-apps'),
      NextResponse.next()
    )
  ).toBeUndefined();
  expect(
    officePageRedirect(
      new NextRequest(
        'https://slides.tuturuuu.com/internal?source=sidebar-apps',
        { method: 'POST' }
      ),
      NextResponse.next()
    )
  ).toBeUndefined();
});
