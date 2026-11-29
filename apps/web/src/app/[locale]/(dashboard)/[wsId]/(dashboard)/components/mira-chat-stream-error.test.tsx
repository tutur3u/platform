// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { MiraChatStreamError } from './mira-chat-stream-error';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

it('shows an inline alert with 44px retry and dismiss actions', () => {
  const onRetry = vi.fn();
  const onDismiss = vi.fn();
  render(<MiraChatStreamError onDismiss={onDismiss} onRetry={onRetry} />);

  expect(screen.getByRole('alert')).toHaveTextContent('reply_failed');
  const retry = screen.getByRole('button', { name: 'retry' });
  const dismiss = screen.getByRole('button', { name: 'dismiss' });
  expect(retry.className).toContain('min-h-11');
  expect(dismiss.className).toContain('size-11');

  fireEvent.click(retry);
  fireEvent.click(dismiss);
  expect(onRetry).toHaveBeenCalledOnce();
  expect(onDismiss).toHaveBeenCalledOnce();
});

it('uses the ChatGPT plan message and hides retry when it cannot run', () => {
  render(<MiraChatStreamError onDismiss={vi.fn()} subscription />);
  expect(screen.getByRole('alert')).toHaveTextContent('chatgpt.request_error');
  expect(screen.queryByRole('button', { name: 'retry' })).toBeNull();
});
