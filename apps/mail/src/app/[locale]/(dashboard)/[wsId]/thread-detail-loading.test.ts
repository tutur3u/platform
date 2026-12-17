// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type {
  MailThreadDetail,
  MailThreadSummary,
} from '@tuturuuu/internal-api';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));

import { ThreadDetail } from './thread-detail';

afterEach(cleanup);
describe('reader actions while loading the next body', () => {
  it('keeps the selected summary archive action enabled while the body is loading', () => {
    const onArchive = vi.fn();
    const onBack = vi.fn();
    render(
      createElement(ThreadDetail, {
        summary: {
          id: 'next',
          subject: 'Next email',
          messageCount: 1,
          starred: true,
        } as MailThreadSummary,
        thread: null,
        loading: true,
        isDraft: false,
        actionPending: false,
        onArchive,
        onBack,
        onForward: vi.fn(),
        onReply: vi.fn(),
        onReplyAll: vi.fn(),
        onStar: vi.fn(),
        onTrash: vi.fn(),
      })
    );
    expect(screen.getByRole('heading', { name: 'Next email' })).toBeTruthy();
    const archive = screen.getByRole('button', {
      name: 'archive',
    }) as HTMLButtonElement;
    expect(archive.disabled).toBe(false);
    fireEvent.click(archive);
    expect(onArchive).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'back_to_messages' }));
    expect(onBack).toHaveBeenCalledOnce();
    expect(screen.getByRole('status', { name: 'loading' })).toBeTruthy();
  });
});

it('does not show a misleading retry-backed compose action when no message is selected', () => {
  const onRetry = vi.fn();
  render(
    createElement(ThreadDetail, {
      thread: null,
      loading: false,
      isDraft: false,
      actionPending: false,
      onRetry,
      onArchive: vi.fn(),
      onBack: vi.fn(),
      onForward: vi.fn(),
      onReply: vi.fn(),
      onReplyAll: vi.fn(),
      onStar: vi.fn(),
      onTrash: vi.fn(),
    })
  );
  expect(screen.queryByRole('button', { name: 'compose' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'retry' })).toBeNull();
});

vi.mock('./thread-message-card', () => ({
  ThreadMessageCard: () => createElement('p', null, 'Loaded email body'),
}));
it.each([
  { loading: true, error: false },
  { loading: false, error: true },
])(
  'keeps cached body visible during refresh $loading / error $error',
  (state) => {
    render(
      createElement(ThreadDetail, {
        ...state,
        thread: {
          thread: { id: 'a', subject: 'Cached email' },
          messages: [{ id: 'm', attachments: [] }],
        } as unknown as MailThreadDetail,
        isDraft: false,
        actionPending: false,
        onArchive: vi.fn(),
        onBack: vi.fn(),
        onForward: vi.fn(),
        onReply: vi.fn(),
        onReplyAll: vi.fn(),
        onStar: vi.fn(),
        onTrash: vi.fn(),
      })
    );
    expect(screen.getByText('Loaded email body')).toBeTruthy();
    expect(screen.queryByRole('status', { name: 'loading' })).toBeNull();
    expect(
      (screen.getByRole('button', { name: 'archive' }) as HTMLButtonElement)
        .disabled
    ).toBe(false);
  }
);

it('keeps near misses beside the bar off the message, without blocking its scroll', () => {
  render(
    createElement(ThreadDetail, {
      thread: {
        thread: { id: 'thread', subject: 'Report' },
        messages: [],
      } as unknown as MailThreadDetail,
      loading: false,
      isDraft: false,
      actionPending: false,
      onArchive: vi.fn(),
      onBack: vi.fn(),
      onForward: vi.fn(),
      onReply: vi.fn(),
      onReplyAll: vi.fn(),
      onStar: vi.fn(),
      onTrash: vi.fn(),
    })
  );
  const guard = document.querySelector('[data-mail-bar-guard]')!;
  // Wheel and touch chain to the scroller only from inside it.
  expect(guard.parentElement!.hasAttribute('data-mail-thread-scroll')).toBe(
    true
  );
  expect(guard.parentElement!.lastElementChild).toBe(guard);
  expect(guard.getAttribute('aria-hidden')).toBe('true');
  expect(guard.className).toContain('sticky');
  expect(guard.firstElementChild!.className).not.toContain('pointer-events');
});

it("names the newest message's labels in the heading", () => {
  const label = (id: string, name: string) => ({ id, kind: 'custom', name });
  const message = (id: string, labels: object[]) => ({
    attachments: [],
    direction: 'inbound',
    fromAddress: `${id}@example.com`,
    id,
    labels,
    recipients: [],
    status: 'received',
  });
  render(
    createElement(ThreadDetail, {
      thread: {
        thread: { id: 'thread', subject: 'Report' },
        messages: [
          message('older', [label('travel', 'Travel')]),
          message('newest', [label('finance', 'Finance')]),
        ],
      } as unknown as MailThreadDetail,
      loading: false,
      isDraft: false,
      actionPending: false,
      onArchive: vi.fn(),
      onBack: vi.fn(),
      onForward: vi.fn(),
      onReply: vi.fn(),
      onReplyAll: vi.fn(),
      onStar: vi.fn(),
      onTrash: vi.fn(),
    })
  );
  const heading = screen.getByRole('heading', { name: 'Report' });
  const shown = heading.closest('header')!.textContent;
  expect(shown).toContain('Finance');
  expect(shown).not.toContain('Travel');
});
