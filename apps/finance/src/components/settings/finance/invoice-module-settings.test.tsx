// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));

import InvoiceModuleSettings from './invoice-module-settings';

const fetchMock = vi.fn();
const answer = (status: number, body = {}) =>
  fetchMock.mockImplementation(async () => Response.json(body, { status }));

function show() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <InvoiceModuleSettings workspaceId="ws" />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('shows a retry, not a switched-off module, when the setting cannot be read', async () => {
  answer(503);
  show();
  expect((await screen.findByRole('alert')).textContent).toContain(
    'unavailable_title'
  );
  expect(screen.queryByRole('switch')).toBeNull();

  answer(200, { value: 'true' });
  fireEvent.click(screen.getByRole('button', { name: 'retry' }));
  expect(
    (await screen.findByRole('switch')).getAttribute('aria-checked')
  ).toBe('true');
});

it('shows a setting that was never saved as off', async () => {
  answer(404);
  show();
  const toggle = await screen.findByRole('switch');
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  expect(toggle.hasAttribute('disabled')).toBe(false);
});

it('locks the switch for people who may not change settings', async () => {
  answer(403);
  show();
  expect((await screen.findByRole('switch')).hasAttribute('disabled')).toBe(
    true
  );
  expect(screen.queryByText('invoices_module_admin_only')).not.toBeNull();
});
