import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { prefixBase } from '@tuturuuu/start-bridge/base-path';
import type { AnchorHTMLAttributes, ReactNode } from 'react';
import { forwardRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The Start build aliases `next/link` to the bridge link, which prefixes
// path-absolute hrefs with the request's mount. This stand-in applies the
// same rule for `tuturuuu.com/nova`, so a link that bypasses `next/link`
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

vi.mock('@/lib/mounted-api', () => ({
  mountedFetch: vi.fn(
    async () => new Response(JSON.stringify({ data: [] }), { status: 200 })
  ),
}));

const { TeamAccordion } = await import('./team-accordion');

afterEach(cleanup);

describe('TeamAccordion under the /nova mount', () => {
  it('links the team management page under the mount', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TeamAccordion teamId="team-1" />
      </QueryClientProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: 'team-tabs.overview' }));

    const manage = await screen.findByRole('link', { name: 'teams.manage' });
    expect(manage.getAttribute('href')).toBe('/nova/teams/team-1');
  });
});
