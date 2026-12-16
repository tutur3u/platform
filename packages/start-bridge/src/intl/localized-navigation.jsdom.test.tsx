// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { IntlProvider } from 'use-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';

const routerPush = vi.fn();
let rawPathname = '/';
const routerReplace = vi.fn();

vi.mock('../next/link', () => ({
  default: ({ href, ...props }: { href: string; children?: ReactNode }) => (
    <a data-client-link="" href={href} {...props} />
  ),
}));
vi.mock('../next/navigation', () => ({
  redirect: vi.fn(),
  usePathname: () => rawPathname,
  useRouter: () => ({ push: routerPush, replace: routerReplace }),
}));

const { Link, usePathname, useRouter } = await import('./localized-navigation');

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  routerPush.mockReset();
  routerReplace.mockReset();
  rawPathname = '/';
});

function inLocale(locale: string, children: ReactNode) {
  return (
    <IntlProvider locale={locale} messages={{}}>
      {children}
    </IntlProvider>
  );
}

describe('satellite localized navigation', () => {
  it('links in the current locale without a prefix through the client router', () => {
    render(inLocale('vi', <Link href="/vi/personal">Docs</Link>));
    const link = screen.getByText('Docs');
    expect(link.getAttribute('href')).toBe('/personal');
    expect(link.hasAttribute('data-client-link')).toBe(true);
  });

  it('loads a link to another locale as a document so the cookie switches', () => {
    render(
      inLocale(
        'en',
        <Link href="/personal" locale="vi" prefetch={false} replace>
          Tiếng Việt
        </Link>
      )
    );
    const link = screen.getByText('Tiếng Việt');
    expect(link.getAttribute('href')).toBe('/vi/personal');
    expect(link.hasAttribute('data-client-link')).toBe(false);
    expect(link.hasAttribute('replace')).toBe(false);
  });

  it('navigates the router within a locale and the document across locales', () => {
    const assign = vi.fn();
    const replace = vi.fn();
    vi.spyOn(window, 'location', 'get').mockReturnValue({
      ...window.location,
      assign,
      replace,
    });
    let router!: ReturnType<typeof useRouter>;
    function Probe() {
      router = useRouter();
      return null;
    }
    render(inLocale('en', <Probe />));

    router.push('/en/personal');
    expect(routerPush).toHaveBeenCalledWith('/personal', undefined);
    router.push('/personal', { locale: 'vi' });
    expect(assign).toHaveBeenCalledWith('/vi/personal');
    router.replace('/personal?x=1', { locale: 'vi' });
    expect(replace).toHaveBeenCalledWith('/vi/personal?x=1');
    expect(routerPush).toHaveBeenCalledTimes(1);
    expect(routerReplace).not.toHaveBeenCalled();
  });

  it('reports app paths without a locale and never as a network path', () => {
    const seen: string[] = [];
    function Probe() {
      seen.push(usePathname());
      return null;
    }
    for (const raw of [
      '/vi/acme/doc',
      '/en',
      '/acme',
      '/en//evil.example',
      '/vi/\\evil.example',
      '//evil.example',
    ]) {
      rawPathname = raw;
      render(inLocale('en', <Probe />));
      cleanup();
    }
    // A leading slash run collapses to one: a same-origin app path.
    expect(seen).toEqual([
      '/acme/doc',
      '/',
      '/acme',
      '/evil.example',
      '/evil.example',
      '/evil.example',
    ]);
  });
});
