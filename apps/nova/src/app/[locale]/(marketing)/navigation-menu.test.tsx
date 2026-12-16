import { cleanup, render, screen } from '@testing-library/react';
import { prefixBase } from '@tuturuuu/start-bridge/base-path';
import type { AnchorHTMLAttributes, ReactNode } from 'react';
import { forwardRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The Start build aliases `next/link` to the bridge link, which prefixes
// path-absolute hrefs with the request's mount. This stand-in applies the
// same rule for `tuturuuu.com/nova`, so a nav entry that bypasses `next/link`
// renders without the mount.
vi.mock('next/link', () => ({
  default: forwardRef<
    HTMLAnchorElement,
    AnchorHTMLAttributes<HTMLAnchorElement> & {
      href: string;
      children?: ReactNode;
    }
  >(function MountedLink({ href, ...props }, ref) {
    return <a {...props} ref={ref} href={prefixBase(href, '/nova')} />;
  }),
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

const { MainNavigationMenu } = await import('./navigation-menu');

afterEach(cleanup);

describe('MainNavigationMenu under the /nova mount', () => {
  it('links Neo League under the mount', () => {
    render(<MainNavigationMenu />);

    expect(
      screen.getByRole('link', { name: 'Neo League' }).getAttribute('href')
    ).toBe('/nova/competitions/neo-league/prompt-the-future/about');
  });

  it('keeps every same-site link under the mount and absolute links as is', () => {
    render(<MainNavigationMenu />);

    const hrefs = screen
      .getAllByRole('link')
      .map((link) => link.getAttribute('href') ?? '');

    expect(hrefs.length).toBeGreaterThan(0);
    for (const href of hrefs) {
      if (href.startsWith('/')) expect(href).toMatch(/^\/nova\//u);
      else expect(href).toMatch(/^https?:\/\//u);
    }
  });
});
