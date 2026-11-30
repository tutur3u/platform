import { describe, expect, it, vi } from 'vitest';
import {
  acceptBatch,
  BATCH_SIZE,
  type Fetcher,
  fetchRoadmapFacts,
  GRAPHQL_URL,
  MAX_CONCURRENT_BATCHES,
  MAX_GRAPHQL_BYTES,
  parsePull,
} from './github-facts';

const SHA = 'a'.repeat(40);

const repository = (data: Record<string, unknown>) =>
  new Response(JSON.stringify({ data: { repository: data } }), {
    status: 200,
  });

describe('parsePull', () => {
  it('maps GraphQL fields and keeps mergedAt only for merged PRs', () => {
    expect(
      parsePull({
        number: 8078,
        title: 'fix: something',
        state: 'MERGED',
        isDraft: false,
        createdAt: '2026-11-10T06:15:15Z',
        mergedAt: '2026-11-12T10:05:59Z',
        reviewDecision: 'APPROVED',
        url: 'https://github.com/tutur3u/platform/pull/8078',
        author: { login: 'vhpx' },
      })
    ).toEqual({
      number: 8078,
      title: 'fix: something',
      state: 'merged',
      draft: false,
      approved: true,
      createdAt: '2026-11-10T06:15:15Z',
      mergedAt: '2026-11-12T10:05:59Z',
      author: 'vhpx',
      url: 'https://github.com/tutur3u/platform/pull/8078',
    });
    expect(parsePull(null)).toBeNull();
    expect(parsePull({ number: 1, state: 'WEIRD', url: 'x' })).toBeNull();
  });
});

describe('fetchRoadmapFacts', () => {
  it('reports no token without calling GitHub', async () => {
    const fetcher = vi.fn<Fetcher>();
    await expect(
      fetchRoadmapFacts({ fetcher, token: ' ', pulls: [1], commits: [] })
    ).resolves.toEqual({ state: 'unavailable', reason: 'no_token' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('batches pull requests and skips deleted ones', async () => {
    const bodies: string[] = [];
    const fetcher: Fetcher = async (_url, init) => {
      bodies.push(String(init?.body));
      return repository({
        p1: {
          number: 1,
          title: 'one',
          state: 'OPEN',
          isDraft: true,
          url: 'https://github.com/tutur3u/platform/pull/1',
        },
        p2: null,
        [`c${SHA}`]: { oid: SHA, committedDate: '2026-11-23T13:31:56Z' },
      });
    };
    const numbers = Array.from({ length: BATCH_SIZE + 1 }, (_, i) => i + 1);
    const facts = await fetchRoadmapFacts({
      fetcher,
      token: 'test-token',
      pulls: [...numbers, 1],
      commits: [SHA, 'not-a-sha'],
    });
    // Two pull batches plus one commit batch.
    expect(bodies).toHaveLength(3);
    expect(bodies.some((body) => body.includes('not-a-sha'))).toBe(false);
    expect(facts.state).toBe('ok');
    if (facts.state === 'ok') {
      expect(facts.pulls.every((pull) => pull.number === 1)).toBe(true);
      expect(facts.pulls[0]?.draft).toBe(true);
      expect(facts.commits).toContainEqual({
        sha: SHA,
        at: '2026-11-23T13:31:56Z',
      });
    }
  });

  it('fails the whole read when any batch fails', async () => {
    let calls = 0;
    const fetcher: Fetcher = async () => {
      calls += 1;
      return calls === 1
        ? repository({})
        : new Response('rate limited', { status: 403 });
    };
    await expect(
      fetchRoadmapFacts({
        fetcher,
        token: 'test-token',
        pulls: [1],
        commits: [SHA],
      })
    ).resolves.toEqual({ state: 'unavailable', reason: 'request_failed' });
  });

  it('times out a stalled request', async () => {
    const fetcher: Fetcher = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('Aborted', 'AbortError'))
        );
      });
    await expect(
      fetchRoadmapFacts({
        fetcher,
        token: 'test-token',
        pulls: [1],
        commits: [],
        timeoutMs: 20,
      })
    ).resolves.toEqual({ state: 'unavailable', reason: 'request_failed' });
  });

  it('times out a body that stalls after the headers', async () => {
    let cancelled = false;
    const fetcher: Fetcher = async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            // Headers and a first chunk arrive, then nothing.
            controller.enqueue(new TextEncoder().encode('{"data":'));
          },
          cancel() {
            cancelled = true;
          },
        }),
        { status: 200 }
      );
    const started = Date.now();
    await expect(
      fetchRoadmapFacts({
        fetcher,
        token: 'test-token',
        pulls: [1],
        commits: [],
        timeoutMs: 30,
      })
    ).resolves.toEqual({ state: 'unavailable', reason: 'request_failed' });
    expect(Date.now() - started).toBeLessThan(2000);
    expect(cancelled).toBe(true);
  });

  it('stops reading a body over the byte cap', async () => {
    let pulled = 0;
    const chunk = new Uint8Array(64 * 1024).fill(32);
    const fetcher: Fetcher = async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            pulled += chunk.byteLength;
            controller.enqueue(chunk);
          },
        }),
        { status: 200 }
      );
    await expect(
      fetchRoadmapFacts({
        fetcher,
        token: 'test-token',
        pulls: [1],
        commits: [],
      })
    ).resolves.toEqual({ state: 'unavailable', reason: 'request_failed' });
    // An endless body is abandoned just past the cap, never buffered whole.
    expect(pulled).toBeGreaterThan(MAX_GRAPHQL_BYTES);
    expect(pulled).toBeLessThan(MAX_GRAPHQL_BYTES + 4 * chunk.byteLength);
  });

  it('posts only to the fixed GraphQL URL without following redirects', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetcher: Fetcher = async (url, init) => {
      calls.push({ url, init });
      return new Response(null, {
        status: 302,
        headers: { location: 'https://attacker.test/graphql' },
      });
    };
    await expect(
      fetchRoadmapFacts({
        fetcher,
        token: 'test-token',
        pulls: [1],
        commits: [],
      })
    ).resolves.toEqual({ state: 'unavailable', reason: 'request_failed' });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(GRAPHQL_URL);
    expect(calls[0]?.init?.method).toBe('POST');
    expect(calls[0]?.init?.redirect).toBe('manual');
  });

  it('sends the token only in the Authorization header', async () => {
    let auth: string | null = null;
    let body = '';
    const fetcher: Fetcher = async (_url, init) => {
      auth = new Headers(init?.headers).get('authorization');
      body = String(init?.body);
      return repository({});
    };
    await fetchRoadmapFacts({
      fetcher,
      token: 'test-token',
      pulls: [1],
      commits: [],
    });
    expect(auth).toBe('Bearer test-token');
    expect(body).not.toContain('test-token');
  });
});

describe('acceptBatch', () => {
  const aliases = ['p1', 'p2'];
  const pr = { number: 1, state: 'MERGED', url: 'u' };

  it('accepts a clean batch and reads only its own aliases', () => {
    expect(
      acceptBatch(
        { data: { repository: { p1: pr, p2: null, injected: pr } } },
        aliases
      )
    ).toEqual({ p1: pr, p2: null });
  });

  it('accepts NOT_FOUND on its own null alias', () => {
    expect(
      acceptBatch(
        {
          data: { repository: { p1: pr, p2: null } },
          errors: [
            { type: 'NOT_FOUND', path: ['repository', 'p2'], message: 'x' },
          ],
        },
        aliases
      )
    ).toEqual({ p1: pr, p2: null });
  });

  it.each([
    [
      'a resource limit with partial data',
      { type: 'RESOURCE_LIMITS_EXCEEDED', message: 'too much' },
    ],
    ['an error without a type', { message: 'Something went wrong' }],
    [
      'NOT_FOUND on an alias outside the batch',
      { type: 'NOT_FOUND', path: ['repository', 'p9'] },
    ],
    [
      'NOT_FOUND on an alias that has data',
      { type: 'NOT_FOUND', path: ['repository', 'p1'] },
    ],
    [
      'NOT_FOUND on a nested path',
      { type: 'NOT_FOUND', path: ['repository', 'p2', 'author'] },
    ],
  ])('fails closed on %s', (_name, error) => {
    expect(
      acceptBatch(
        { data: { repository: { p1: pr, p2: null } }, errors: [error] },
        aliases
      )
    ).toBeNull();
  });

  it('fails closed on malformed errors or missing data', () => {
    expect(
      acceptBatch({ data: { repository: { p1: pr } }, errors: 'boom' }, aliases)
    ).toBeNull();
    expect(acceptBatch({ errors: [] }, aliases)).toBeNull();
    expect(acceptBatch(null, aliases)).toBeNull();
  });
});

describe('fetchRoadmapFacts concurrency', () => {
  it('keeps at most MAX_CONCURRENT_BATCHES requests in flight', async () => {
    let inFlight = 0;
    let peak = 0;
    const fetcher: Fetcher = async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      return new Response(JSON.stringify({ data: { repository: {} } }), {
        status: 200,
      });
    };
    const facts = await fetchRoadmapFacts({
      fetcher,
      token: 'test-token',
      pulls: Array.from({ length: BATCH_SIZE * 6 }, (_, i) => i + 1),
      commits: [SHA],
    });
    expect(facts.state).toBe('ok');
    expect(peak).toBe(MAX_CONCURRENT_BATCHES);
  });
});

describe('fetchRoadmapFacts partial responses', () => {
  it('is unavailable when an HTTP 200 batch mixes data and errors', async () => {
    const fetcher: Fetcher = async () =>
      new Response(
        JSON.stringify({
          data: {
            repository: {
              p1: {
                number: 1,
                title: 'one',
                state: 'MERGED',
                url: 'https://github.com/tutur3u/platform/pull/1',
              },
              p2: null,
            },
          },
          errors: [
            {
              type: 'RESOURCE_LIMITS_EXCEEDED',
              message: 'Resource limits for this query exceeded.',
            },
          ],
        }),
        { status: 200 }
      );
    await expect(
      fetchRoadmapFacts({
        fetcher,
        token: 'test-token',
        pulls: [1, 2],
        commits: [],
      })
    ).resolves.toEqual({ state: 'unavailable', reason: 'request_failed' });
  });
});
