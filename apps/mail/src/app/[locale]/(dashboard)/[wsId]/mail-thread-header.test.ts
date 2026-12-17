// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { MailLabel } from '@tuturuuu/internal-api';
import { createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { MailThreadHeader } from './mail-thread-header';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: { count?: number }) =>
    values?.count === undefined ? key : `${key}:${values.count}`,
}));
afterEach(cleanup);

it('shows only the subject for one plain message', () => {
  const { container } = render(
    createElement(MailThreadHeader, { messageCount: 1, subject: 'Hello' })
  );
  expect(screen.getByRole('heading', { name: 'Hello' })).toBeTruthy();
  expect(container.textContent).toBe('Hello');
  expect(screen.queryByRole('button')).toBeNull();
});

it('adds the count, labels and files a conversation has', () => {
  const onToggleAttachments = vi.fn();
  render(
    createElement(MailThreadHeader, {
      attachmentCount: 3,
      labels: [{ id: 'a', kind: 'custom', name: 'Finance' } as MailLabel],
      messageCount: 4,
      onToggleAttachments,
      subject: 'Hello',
    })
  );
  expect(screen.getByText('message_count:4')).toBeTruthy();
  expect(screen.getByText('Finance')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'attachments (3)' }));
  expect(onToggleAttachments).toHaveBeenCalledOnce();
});
