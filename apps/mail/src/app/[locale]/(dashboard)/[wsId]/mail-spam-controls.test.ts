// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { MailMessageDetail } from '@tuturuuu/internal-api';
import { createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mailKeyboardCommand } from './mail-keyboard-commands';
import { MailKeyboardHelp } from './mail-keyboard-help';
import { MailReportSpamButton } from './mail-report-spam-button';
import { MailSpamBanner } from './mail-spam-banner';
import {
  canReportMailSpam,
  MAIL_REPORT_SPAM_EVENT,
} from './use-mail-spam-feedback';

const mocks = vi.hoisted(() => ({ mutate: vi.fn(), role: 'owner' }));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('./use-mail-bootstrap', () => ({
  useMailBootstrap: () => ({
    data: { mailboxes: [{ id: 'mailbox', role: mocks.role }] },
  }),
}));
vi.mock('@tanstack/react-query', async (original) => ({
  ...(await original<typeof import('@tanstack/react-query')>()),
  useMutation: () => ({ isPending: false, mutate: mocks.mutate }),
  useQueryClient: () => ({}),
}));
vi.mock('./mail-keyboard-preference', () => ({
  useMailKeyboardPreference: () => [true, vi.fn()],
}));

const message = {
  direction: 'inbound',
  id: 'message',
  mailboxId: 'mailbox',
  status: 'quarantined',
} as MailMessageDetail;

function renderControls() {
  render(
    h(
      'div',
      null,
      h(MailSpamBanner, { message, workspaceId: 'ws' }),
      h(MailReportSpamButton, {
        messages: [{ ...message, status: 'received' }],
        threadId: 'thread',
        workspaceId: 'ws',
      })
    )
  );
}

const press = () =>
  window.dispatchEvent(
    new CustomEvent(MAIL_REPORT_SPAM_EVENT, {
      cancelable: true,
      detail: { threadId: 'thread' },
    })
  );

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it.each([
  ['delivered mail', { status: 'received' }],
  ['sent mail', { direction: 'outbound' }],
] as const)('shows no Spam notice on %s', (_label, change) => {
  render(
    h(MailSpamBanner, {
      message: { ...message, ...change } as MailMessageDetail,
      workspaceId: 'ws',
    })
  );
  expect(screen.queryByText('in_spam')).toBeNull();
});

it('maps ! to Report spam', () => {
  const event = { altKey: false, ctrlKey: false, key: '!', metaKey: false };
  expect(mailKeyboardCommand({ ...event, shiftKey: true })).toBe('report_spam');
});

describe('spam controls by mailbox role', () => {
  it.each(['owner', 'admin'])('offers them to an %s', (role) => {
    mocks.role = role;
    renderControls();
    expect(screen.getByRole('button', { name: 'not_spam' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'report_spam' })).toBeTruthy();
    press();
    expect(mocks.mutate).toHaveBeenCalledExactlyOnceWith({
      messageId: 'message',
      verdict: 'spam',
    });
  });

  it.each(['sender', 'viewer'])(
    'shows a %s the notice without any action',
    (role) => {
      mocks.role = role;
      renderControls();
      expect(screen.getByText('in_spam')).toBeTruthy();
      expect(screen.queryAllByRole('button')).toEqual([]);
      press();
      expect(mocks.mutate).not.toHaveBeenCalled();
    }
  );

  it.each(['owner', 'admin', 'sender', 'viewer'] as const)(
    'lists the shortcut only when a %s can use it',
    (role) => {
      const allowed = role === 'owner' || role === 'admin';
      render(
        h(MailKeyboardHelp, {
          canReportSpam: canReportMailSpam(role),
          onOpenChange: vi.fn(),
          open: true,
        })
      );
      expect(screen.queryAllByText('spam_filter.report_spam')).toHaveLength(
        allowed ? 1 : 0
      );
    }
  );
});
