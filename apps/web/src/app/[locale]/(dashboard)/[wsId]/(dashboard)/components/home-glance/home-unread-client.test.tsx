// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import en from '../../../../../../../../messages/en.json';
import { HomeUnread } from './home-unread';

// The real API client, which sends some reads again by itself.
const MINUTE = 60_000;
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const send = vi.fn<typeof fetch>();
const asked = () =>
  ['/chat/unread', '/mail/bootstrap'].map(
    (part) =>
      send.mock.calls.filter(([url]) => String(url).includes(part)).length
  );

function open(client = new QueryClient()) {
  return render(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      <QueryClientProvider client={client}>
        <HomeUnread userId="me" wsId="ws" />
      </QueryClientProvider>
    </NextIntlClientProvider>
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', send);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  send.mockReset();
});

it.each([429, 503])('asks once when a %s says to wait', async (status) => {
  send.mockImplementation(
    async () => new Response('{}', { headers: { 'Retry-After': '5' }, status })
  );
  const { container, unmount } = open();
  await pass(MINUTE - 1);
  expect(asked()).toEqual([1, 1]);
  expect(container).toBeEmptyDOMElement();

  unmount();
  await pass(10 * MINUTE);
  expect(asked()).toEqual([1, 1]);
});

it('asks once when Home is left and opened again before the answer', async () => {
  send.mockImplementation(async () => {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    return Response.json({});
  });
  const client = new QueryClient();
  const first = open(client);
  await pass(1000);
  first.unmount();
  await pass(0);
  open(client);
  await pass(MINUTE - 2000);
  expect(asked()).toEqual([1, 1]);
});
