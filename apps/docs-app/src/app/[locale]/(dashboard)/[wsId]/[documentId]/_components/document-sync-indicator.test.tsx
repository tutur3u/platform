// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import en from '../../../../../../../messages/en.json';
import vi_ from '../../../../../../../messages/vi.json';
import {
  DocumentSyncIndicator,
  type SyncStatus,
} from './document-sync-indicator';

afterEach(cleanup);
function mount(status: SyncStatus, locale: 'en' | 'vi' = 'en') {
  const onRetry = vi.fn();
  render(
    <NextIntlClientProvider
      locale={locale}
      messages={locale === 'en' ? en : vi_}
    >
      <DocumentSyncIndicator status={status} onRetry={onRetry} />
    </NextIntlClientProvider>
  );
  return onRetry;
}

it('keeps a save failure visible with its reason and a Retry button', () => {
  const onRetry = mount({
    type: 'error',
    message: 'Not saved: Server problem',
    timestamp: 0,
  });
  expect(screen.getByRole('alert').textContent).toContain(
    'Not saved: Server problem'
  );
  fireEvent.click(screen.getByRole('button', { name: en['docs-app'].retry }));
  expect(onRetry).toHaveBeenCalledOnce();
});

it('hides Retry when the failure cannot be retried', () => {
  mount({ type: 'error', message: 'x', timestamp: 0, retryable: false });
  expect(screen.queryByRole('button')).toBeNull();
});

it('announces saving and saved states in the active locale', () => {
  mount({ type: 'saving', message: '', timestamp: 0 }, 'vi');
  expect(screen.getByRole('status').textContent).toBe(vi_['docs-app'].saving);
  cleanup();
  mount({ type: 'saved', message: '', timestamp: Date.now() });
  expect(screen.getByRole('status').textContent).toMatch(/^Saved /);
});
