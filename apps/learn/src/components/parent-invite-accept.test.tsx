import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const mocks = vi.hoisted(() => ({ accept: vi.fn(), query: '' }));
vi.mock('@tuturuuu/internal-api/tulearn', () => ({
  acceptTulearnParentInvite: mocks.accept,
}));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(mocks.query),
}));
vi.mock('@/i18n/navigation', () => ({
  Link: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

import { ParentInviteAccept } from './parent-invite-accept';

afterEach(cleanup);

it.each([
  ['', true],
  ['&app=easy', false],
])(
  'offers Learn after accepting only for Learn invites: %s',
  async (app, learn) => {
    mocks.query = `workspace=workspace-a&token=synthetic${app}`;
    mocks.accept.mockResolvedValue({ link: { id: 'link-1' } });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
          <ParentInviteAccept />
        </NextIntlClientProvider>
      </QueryClientProvider>
    );
    const accept = screen.getByRole('button');
    fireEvent.click(accept);
    await vi.waitFor(() => expect(screen.queryByRole('button')).toBeNull());

    expect(mocks.accept).toHaveBeenCalledWith('workspace-a', 'synthetic');
    expect(screen.queryAllByRole('link')).toHaveLength(learn ? 1 : 0);
  }
);
