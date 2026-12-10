import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import { BillSplitsPage } from './page';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function renderSplit(locale: string, cache: QueryClient) {
  const messages = await import(
    `../../../../../../../apps/finance/messages/${locale}.json`
  );
  return render(
    <NextIntlClientProvider
      locale={locale}
      messages={{ 'bill-splits': messages.default['bill-splits'] }}
      timeZone="UTC"
    >
      <QueryClientProvider client={cache}>
        <BillSplitsPage
          wsId="workspace"
          locale={locale}
          currency="USD"
          stoppedMessage={messages.default['bill-splits']['live-stopped']}
          reloadLabel={messages.default['bill-splits'].reload}
          canCreate={false}
          canShare={false}
          bankEnabled={false}
          canReadBank={false}
          realtimeEnabled
          remindersEnabled={false}
          platformOrigin="https://example.test"
          splitId="split"
        />
      </QueryClientProvider>
    </NextIntlClientProvider>
  );
}

it.each([
  ['en', 'Live updates stopped.', 'Reload'],
  ['vi', 'Cập nhật trực tiếp đã dừng.', 'Tải lại'],
])(
  'shows the stopped action in %s while a detail read is pending',
  async (locale, stopped, reload) => {
    let detailSignal: AbortSignal | undefined;
    const mint = vi.fn(async () => Response.json({}, { status: 401 }));
    vi.stubGlobal('fetch', (url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url).endsWith('/realtime/channels')) return mint();
      detailSignal = init?.signal ?? undefined;
      return new Promise<Response>(() => {});
    });
    const cache = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const view = await renderSplit(locale, cache);
    await act(async () => {});
    expect(screen.getByRole('alert').textContent).toContain(stopped);
    expect(screen.getByRole('button', { name: reload })).toBeTruthy();
    expect(mint).toHaveBeenCalledTimes(1);
    view.unmount();
    expect(detailSignal?.aborted).toBe(true);
    cache.clear();
  }
);

it.each([401, 403])('stops fallback reads after HTTP %s', async (status) => {
  vi.useFakeTimers();
  const denied = vi.fn(async () => Response.json({}, { status }));
  vi.stubGlobal('fetch', (url: RequestInfo | URL) =>
    String(url).endsWith('/realtime/channels')
      ? Response.json({}, { status })
      : denied()
  );
  const cache = new QueryClient({
    defaultOptions: { queries: { retryDelay: 1 } },
  });
  const view = await renderSplit('en', cache);
  try {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(61_000);
    });
    expect(denied).toHaveBeenCalledTimes(1);
  } finally {
    view.unmount();
    cache.clear();
  }
});
