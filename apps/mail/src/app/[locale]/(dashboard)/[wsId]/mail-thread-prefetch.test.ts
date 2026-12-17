// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type {
  MailThreadDetail,
  MailThreadSummary,
} from '@tuturuuu/internal-api';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import { createElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ get: vi.fn(), update: vi.fn() }));
vi.mock('@tuturuuu/internal-api', () => ({
  getMailThread: mocks.get,
  updateMailThreadState: mocks.update,
}));

import { mailThreadDetailQuery } from './mail-thread-detail-query';
import {
  createMailThreadPrefetcher,
  MAIL_PREFETCH_LIMITS,
  mailPrefetchCandidates,
} from './mail-thread-prefetch';
import { useMailThreadPrefetch } from './use-mail-thread-prefetch';

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

const tracker = 'https://tracker.example/pixel.gif';
function detail(id: string): MailThreadDetail {
  return {
    thread: { id, mailboxId: 'box', subject: id, unreadCount: 1 },
    messages: [
      {
        id: `${id}-m`,
        attachments: [],
        unread: true,
        sanitizedHtml: `<p>Body ${id}</p><img src="${tracker}">`,
      },
    ],
  } as unknown as MailThreadDetail;
}
const immediate = (work: () => void) => {
  work();
  return { cancel: () => {} };
};
const flush = () => new Promise((done) => setTimeout(done, 0));

function prefetcher(client: QueryClient, extra = {}) {
  return createMailThreadPrefetcher({
    client,
    workspaceId: 'ws',
    mailboxId: 'box',
    canPrefetch: () => true,
    scheduleIdle: immediate,
    ...extra,
  });
}

describe('mail thread prefetch', () => {
  it('fills the detail view cache without marking read or loading remote images', async () => {
    mocks.get.mockImplementation(async (_ws, _box, id: string) => detail(id));
    const ImageSpy = vi.fn();
    vi.stubGlobal('Image', ImageSpy);
    const client = new QueryClient();
    prefetcher(client).intent('a');
    await flush();
    expect(
      client.getQueryData(
        mailThreadDetailQuery(client, 'ws', 'box', 'a').queryKey
      )
    ).toEqual(detail('a'));
    expect(mocks.update).not.toHaveBeenCalled();
    expect(client.getMutationCache().getAll()).toHaveLength(0);
    expect(document.querySelectorAll('img, iframe')).toHaveLength(0);
    expect(ImageSpy).not.toHaveBeenCalled();
  });

  it('warms unread rows and open-thread neighbors from the hook without marking read', async () => {
    mocks.get.mockImplementation(async (_ws, _box, id: string) => detail(id));
    const client = new QueryClient();
    const threads = ['a', 'b', 'c'].map(
      (id) => ({ id, unreadCount: 1 }) as MailThreadSummary
    );
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client }, children);
    renderHook(
      () =>
        useMailThreadPrefetch({
          workspaceId: 'ws',
          mailboxId: 'box',
          scope: 'inbox',
          threads,
          threadId: 'b',
          setThreadId: vi.fn(),
        }),
      { wrapper }
    );
    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(2));
    expect(mocks.get.mock.calls.map((call) => call[2]).sort()).toEqual([
      'a',
      'c',
    ]);
    expect(mocks.update).not.toHaveBeenCalled();
    expect(document.querySelectorAll('img, iframe')).toHaveLength(0);
  });

  it('keeps at most two requests in flight and dedupes repeated ids', async () => {
    const pending: Array<() => void> = [];
    mocks.get.mockImplementation(
      (_ws, _box, id: string) =>
        new Promise((done) => pending.push(() => done(detail(id))))
    );
    const client = new QueryClient();
    const warm = prefetcher(client);
    warm.idle(['a', 'b', 'c', 'a']);
    warm.intent('b');
    expect(mocks.get).toHaveBeenCalledTimes(2);
    // The reader observing a prefetching key shares its request.
    void client.fetchQuery(mailThreadDetailQuery(client, 'ws', 'box', 'a'));
    expect(mocks.get).toHaveBeenCalledTimes(2);
    pending.shift()!();
    await flush();
    expect(mocks.get).toHaveBeenCalledTimes(3);
    for (const done of pending.splice(0)) done();
    await flush();
    expect(mocks.get).toHaveBeenCalledTimes(3);
  });

  it('skips ids cached within the freshness window', async () => {
    mocks.get.mockImplementation(async (_ws, _box, id: string) => detail(id));
    const client = new QueryClient();
    client.setQueryData(
      mailThreadDetailQuery(client, 'ws', 'box', 'a').queryKey,
      detail('a')
    );
    // Invalidation after a read must not trigger a fresh prefetch burst.
    await client.invalidateQueries({ queryKey: ['mail', 'ws', 'box'] });
    prefetcher(client).idle(['a']);
    await flush();
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it('stops and pauses after a rate limit answer', async () => {
    mocks.get.mockRejectedValue(new InternalApiError('slow down', 429));
    const client = new QueryClient();
    const warm = prefetcher(client);
    warm.idle(['a', 'b', 'c']);
    await flush();
    expect(mocks.get).toHaveBeenCalledTimes(2);
    warm.intent('d');
    prefetcher(client).idle(['e']);
    await flush();
    expect(mocks.get).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['save-data', { saveData: true }, 'visible'],
    ['2g', { effectiveType: '2g' }, 'visible'],
    ['hidden tab', {}, 'hidden'],
  ])('does not prefetch on %s', async (_name, connection, visibility) => {
    vi.stubGlobal('navigator', { ...navigator, connection });
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(
      visibility as DocumentVisibilityState
    );
    const client = new QueryClient();
    createMailThreadPrefetcher({
      client,
      workspaceId: 'ws',
      mailboxId: 'box',
      scheduleIdle: immediate,
    }).intent('a');
    await flush();
    expect(mocks.get).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it('drops queued idle work when the scope is cancelled', async () => {
    let idleWork: (() => void) | undefined;
    const client = new QueryClient();
    const warm = prefetcher(client, {
      scheduleIdle: (work: () => void) => {
        idleWork = work;
        return { cancel: () => (idleWork = undefined) };
      },
    });
    warm.idle(['a', 'b']);
    warm.cancel();
    idleWork?.();
    await flush();
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it('evicts the oldest unobserved prefetched details beyond the cap', async () => {
    mocks.get.mockImplementation(async (_ws, _box, id: string) => detail(id));
    const client = new QueryClient();
    const warm = prefetcher(client);
    const total = MAIL_PREFETCH_LIMITS.retainedDetails + 2;
    for (let index = 0; index < total; index += 1) {
      warm.intent(`t${index}`);
      await flush();
    }
    const cached = client
      .getQueryCache()
      .findAll({ queryKey: ['mail', 'ws', 'box', 'thread'] });
    expect(cached).toHaveLength(MAIL_PREFETCH_LIMITS.retainedDetails);
    expect(
      client.getQueryData(
        mailThreadDetailQuery(client, 'ws', 'box', 't0').queryKey
      )
    ).toBeUndefined();
  });

  it('puts neighbors first and caps unread rows', () => {
    const threads = Array.from({ length: 20 }, (_, index) => ({
      id: `t${index}`,
      unreadCount: index % 2,
    }));
    const ids = mailPrefetchCandidates(threads, 't10');
    expect(ids.slice(0, 2)).toEqual(['t11', 't9']);
    expect(ids).not.toContain('t10');
    expect(ids.length).toBeLessThanOrEqual(2 + MAIL_PREFETCH_LIMITS.unreadRows);
  });
});
