import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const mocks = vi.hoisted(() => ({
  accept: vi.fn(),
  refresh: vi.fn(),
  replace: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api/tulearn', () => ({
  acceptTulearnParentLink: mocks.accept,
}));
vi.mock('@/i18n/navigation', () => ({
  Link: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
  useRouter: () => ({ refresh: mocks.refresh, replace: mocks.replace }),
}));

import { ParentPendingLinks } from './parent-pending-links';

const link = {
  createdAt: '2026-11-01T00:00:00.000Z',
  id: 'link-1',
  learnerName: 'Minh',
  verifiable: true,
  workspaceId: 'workspace-a',
  workspaceName: 'Synthetic School',
};

function renderLinks(state: Parameters<typeof ParentPendingLinks>[0]['state']) {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <ParentPendingLinks state={state} />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  mocks.accept.mockReset();
  mocks.refresh.mockReset();
  mocks.replace.mockReset();
});
afterEach(cleanup);

it('never accepts until the parent confirms in the dialog', async () => {
  mocks.accept.mockResolvedValue({ link: { id: 'link-1', status: 'active' } });
  renderLinks({ kind: 'ready', links: [link] });

  expect(screen.getByText('Minh')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Review' }));
  expect(await screen.findByText('Link with Minh?')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(mocks.accept).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'Review' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Yes, accept' }));

  expect(await screen.findByRole('link', { name: 'Open Learn' })).toBeTruthy();
  expect(mocks.accept).toHaveBeenCalledTimes(1);
  expect(mocks.accept).toHaveBeenCalledWith('workspace-a', 'link-1');
  expect(screen.getByRole('status').textContent).toContain('Link accepted');
});

it('offers no accept action for a re-linked learner', () => {
  renderLinks({ kind: 'ready', links: [{ ...link, verifiable: false }] });
  expect(screen.queryByRole('button', { name: 'Review' })).toBeNull();
  expect(screen.getByText(/account changed/)).toBeTruthy();
});

it('shows a terminal message without retry when the link is gone', async () => {
  mocks.accept.mockRejectedValue(
    Object.assign(new Error('x'), { status: 409 })
  );
  renderLinks({ kind: 'ready', links: [link] });
  fireEvent.click(screen.getByRole('button', { name: 'Review' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Yes, accept' }));

  expect((await screen.findByRole('alert')).textContent).toContain(
    'no longer available'
  );
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
});

it('lets the parent retry after an unexpected failure', async () => {
  mocks.accept.mockRejectedValue(
    Object.assign(new Error('x'), { status: 500 })
  );
  renderLinks({ kind: 'ready', links: [link] });
  fireEvent.click(screen.getByRole('button', { name: 'Review' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Yes, accept' }));

  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('Link with Minh?')).toBeTruthy();
  expect(mocks.accept).toHaveBeenCalledTimes(1);
});

it('renders empty and load-error states', () => {
  renderLinks({ kind: 'empty' });
  expect(
    screen.getByText('No learner links are waiting for you.')
  ).toBeTruthy();
  cleanup();

  renderLinks({ kind: 'error' });
  expect(screen.getByRole('alert').textContent).toContain('could not load');
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(mocks.refresh).toHaveBeenCalledTimes(1);
});

it('refreshes the Learn login on a 401 instead of offering to retry consent', async () => {
  mocks.accept.mockRejectedValue({ status: 401 });
  renderLinks({ kind: 'ready', links: [link] });
  fireEvent.click(screen.getByRole('button', { name: 'Review' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Yes, accept' }));

  await vi.waitFor(() => {
    expect(mocks.replace).toHaveBeenCalledWith(
      '/login?next=/parent-links&refresh=1'
    );
    expect(screen.queryByRole('button', { name: 'Review' })).toBeNull();
  });
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  expect(mocks.accept).toHaveBeenCalledTimes(1);
});
