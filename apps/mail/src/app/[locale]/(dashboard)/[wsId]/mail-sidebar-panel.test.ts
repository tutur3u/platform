// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { withNuqsTestingAdapter } from 'nuqs/adapters/testing';
import { type ComponentProps, createElement as h } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { MailSidebarPanel } from './mail-sidebar-panel';

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/personal/inbox',
  useSearchParams: () => new URLSearchParams('mailbox=mine'),
}));
vi.mock('next/link', () => ({
  default: ({
    prefetch: _prefetch,
    ...props
  }: ComponentProps<'a'> & { prefetch?: boolean }) => h('a', props),
}));
vi.mock('./mail-source', () => ({
  useConnectedByDefault: () => false,
  useMailSource: () => ({ source: 'managed', accountId: null }),
}));
vi.mock('./connected-mail-accounts', () => ({
  useConnectedMailAccounts: () => ({ query: { data: [] } }),
}));
vi.mock('./mailbox-selection', () => ({
  useMailboxSelection: () => {
    const mailboxes = [
      { id: 'mine', type: 'personal', displayName: 'Me', address: 'me@x.test' },
      { id: 'team', type: 'shared', displayName: 'Team', address: 't@x.test' },
    ];
    return {
      activeMailbox: mailboxes[0],
      activeMailboxId: 'mine',
      bootstrapQuery: { isLoading: false },
      organizationQuery: { isLoading: false },
      mailboxes,
    };
  },
}));
vi.mock('./mail-create-shared-mailbox-dialog', () => ({
  MailCreateSharedMailboxDialog: () => null,
}));
vi.mock('./mail-settings-dialog', () => ({
  MailSettingsDialog: ({ open }: { open: boolean }) =>
    open ? h('div', { role: 'dialog', 'aria-label': 'Mail settings' }) : null,
}));

const css = readFileSync(
  resolve(__dirname, '../../../../../../../packages/ui/src/desktop-shell.css'),
  'utf8'
);
const originalUrl = window.location.href;

afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute('data-desktop-shell');
  window.history.replaceState(null, '', originalUrl);
});

it.each([
  { desktop: false, isCollapsed: false },
  { desktop: true, isCollapsed: false },
  { desktop: true, isCollapsed: true },
])(
  'keeps Mail actions (desktop=$desktop, collapsed=$isCollapsed)',
  async ({ desktop, isCollapsed }) => {
    const root = document.documentElement;
    if (desktop) root.setAttribute('data-desktop-shell', 'apps');
    const onCompose = vi.fn();
    const inboxPath = '/personal/inbox';
    render(
      h(
        QueryClientProvider,
        { client: new QueryClient() },
        h(
          'aside',
          { 'data-slot': 'app-sidebar' },
          h('style', null, css),
          h('span', { 'data-shell-brand': '' }, 'Brand'),
          h(MailSidebarPanel, {
            folderLinks: [
              { id: 'mail.folder.inbox', title: 'Inbox', href: inboxPath },
            ],
            isCollapsed,
            onCompose,
            workspaceId: 'personal',
          })
        )
      ),
      { wrapper: withNuqsTestingAdapter({ hasMemory: true }) }
    );

    const brand = screen.getByText('Brand');
    expect(getComputedStyle(brand).display === 'none').toBe(desktop);
    const button = (name: string | RegExp) =>
      screen.getByRole('button', { name });
    if (!isCollapsed) {
      expect(button('switch_account').textContent).toContain('Me');
    }
    const inbox = screen.getByRole('link', { name: 'Inbox', current: 'page' });
    const href = inbox.getAttribute('href');
    expect(href).toBe(`${inboxPath}?connected=&mailbox=mine`);
    fireEvent.click(button('compose'));
    expect(onCompose).toHaveBeenCalledOnce();
    fireEvent.click(button(/^Team/));
    const params = new URLSearchParams(window.location.search);
    expect(params.get('mailbox')).toBe('team');
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(button('settings'));
    await screen.findByRole('dialog', { name: 'Mail settings' });
  }
);
