// @vitest-environment jsdom
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import type { MailThreadDetail } from '@tuturuuu/internal-api';
import { createElement, useLayoutEffect } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ get: vi.fn(), update: vi.fn() }));
vi.mock('@tuturuuu/internal-api', () => ({
  getMailThread: mocks.get,
  updateMailThreadState: mocks.update,
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('./thread-message-card', () => ({
  ThreadMessageCard: ({ message }: { message: { id: string } }) =>
    createElement('p', null, `Body ${message.id}`),
}));

import { mailThreadDetailQuery } from './mail-thread-detail-query';
import { createMailThreadPrefetcher } from './mail-thread-prefetch';
import {
  MAIL_THREAD_SWITCH_MEASURE,
  markMailThreadSelected,
} from './mail-thread-switch-timing';
import { ThreadDetail } from './thread-detail';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function detail(id: string): MailThreadDetail {
  return {
    thread: { id, mailboxId: 'box', subject: `Subject ${id}`, unreadCount: 0 },
    messages: [{ id: `${id}-m`, attachments: [] }],
  } as unknown as MailThreadDetail;
}

// Mirrors the reader wiring in mail-client: same query options, `isLoading`
// drives the skeleton, data drives the body.
function Reader({ client, id }: { client: QueryClient; id: string }) {
  const query = useQuery(mailThreadDetailQuery(client, 'ws', 'box', id));
  const loadingCommit = query.isLoading;
  useLayoutEffect(() => {
    if (loadingCommit) commits.push('loading');
  });
  return createElement(ThreadDetail, {
    thread: query.data ?? null,
    loading: query.isLoading,
    isDraft: false,
    actionPending: false,
    onArchive: vi.fn(),
    onBack: vi.fn(),
    onForward: vi.fn(),
    onReply: vi.fn(),
    onReplyAll: vi.fn(),
    onStar: vi.fn(),
    onTrash: vi.fn(),
  });
}
const commits: string[] = [];

async function switchTo(client: QueryClient, rerender: (ui: never) => void) {
  commits.length = 0;
  performance.clearMeasures(MAIL_THREAD_SWITCH_MEASURE);
  markMailThreadSelected();
  const started = performance.now();
  act(() =>
    rerender(
      createElement(
        QueryClientProvider,
        { client },
        createElement(Reader, { client, id: 'next' })
      ) as never
    )
  );
  const syncBody = screen.queryByText('Body next-m') !== null;
  await screen.findByText('Body next-m');
  return {
    syncBody,
    elapsed: performance.now() - started,
    measured:
      performance.getEntriesByName(MAIL_THREAD_SWITCH_MEASURE).at(-1)
        ?.duration ?? Number.NaN,
  };
}

function mount(client: QueryClient) {
  return render(
    createElement(
      QueryClientProvider,
      { client },
      createElement(Reader, { client, id: 'current' })
    )
  );
}

it('renders a prefetched thread in the switching commit without a loading state', async () => {
  mocks.get.mockImplementation(async (_ws, _box, id: string) => detail(id));
  const client = new QueryClient();
  const { rerender } = mount(client);
  await screen.findByText('Body current-m');
  createMailThreadPrefetcher({
    client,
    workspaceId: 'ws',
    mailboxId: 'box',
    canPrefetch: () => true,
  }).intent('next');
  await act(() => new Promise((done) => setTimeout(done, 0)));
  const calls = mocks.get.mock.calls.length;

  const hit = await switchTo(client, rerender);
  expect(hit.syncBody).toBe(true);
  expect(commits).not.toContain('loading');
  expect(mocks.get.mock.calls.length).toBe(calls);
  expect(mocks.update).not.toHaveBeenCalled();
  expect(hit.measured).toBeLessThan(100);
  console.info(
    `[mail:thread-switch] cache hit: ${hit.measured.toFixed(2)} ms (render ${hit.elapsed.toFixed(2)} ms)`
  );
});

it('shows the loading state on a cache miss until the body arrives', async () => {
  const delayMs = 50;
  mocks.get.mockImplementation(
    (_ws, _box, id: string) =>
      new Promise((done) => setTimeout(() => done(detail(id)), delayMs))
  );
  const client = new QueryClient();
  const { rerender } = mount(client);
  await screen.findByText('Body current-m', undefined, { timeout: 2_000 });

  const miss = await switchTo(client, rerender);
  expect(miss.syncBody).toBe(false);
  expect(commits).toContain('loading');
  expect(miss.measured).toBeGreaterThanOrEqual(delayMs - 5);
  console.info(
    `[mail:thread-switch] cache miss (${delayMs} ms simulated API): ${miss.measured.toFixed(2)} ms`
  );
});
