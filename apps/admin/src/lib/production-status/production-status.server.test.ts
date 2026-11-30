import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type Fetcher,
  GITHUB_TIMEOUT_MS,
  PROBE_TIMEOUT_MS,
  type ProductionStatusSnapshot,
} from './aggregate';

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/utils/platform-release', () => ({}));
vi.mock('./projects', () => ({
  PRODUCTION_PROJECTS: [
    {
      id: 'test-app',
      name: 'Test app',
      group: 'satellite',
      href: 'https://app.test',
      probe: { kind: 'build-info', url: 'https://app.test/api/build-info' },
    },
  ],
}));

const SHA = 'a'.repeat(40);

describe.each([
  {
    source: 'build-info',
    url: 'https://app.test/api/build-info',
    timeout: PROBE_TIMEOUT_MS,
    limit: 64 * 1024,
  },
  {
    source: 'GitHub',
    url: 'https://api.github.com/repos/tutur3u/platform/commits/main',
    timeout: GITHUB_TIMEOUT_MS,
    limit: 2 * 1024 * 1024,
  },
])('$source response', ({ source, url, timeout, limit }) => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function stubFetch(first: Response) {
    let signal: AbortSignal | null | undefined;
    const target = vi.fn<Fetcher>(async (_url, init) => {
      signal = init?.signal;
      return Response.json({ sha: SHA, commitHash: SHA });
    });
    target.mockImplementationOnce(async (_url, init) => {
      signal = init?.signal;
      return first;
    });
    vi.stubGlobal('fetch', (input: string, init?: RequestInit) =>
      input === url
        ? target(input, init)
        : Promise.resolve(new Response(null, { status: 503 }))
    );
    return { target, signal: () => signal };
  }

  function expectDegraded(snapshot: ProductionStatusSnapshot) {
    if (source === 'build-info') {
      expect(snapshot.projects[0]?.probe.state).toBe('unreachable');
    } else {
      expect(snapshot.main).toBeNull();
    }
  }

  it('times out after headers and lets the next viewer retry', async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    const pull = vi.fn();
    const { target, signal } = stubFetch(
      new Response(new ReadableStream({ pull, cancel }, { highWaterMark: 0 }))
    );
    const { getProductionStatus } = await import('./production-status.server');

    const first = getProductionStatus();
    const concurrent = getProductionStatus();
    await vi.advanceTimersByTimeAsync(timeout - 1);
    expect(pull).toHaveBeenCalled();
    expect(target).toHaveBeenCalledTimes(1);
    expect(signal()?.aborted).toBe(false);
    expect(cancel).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    const snapshot = await first;
    expect(await concurrent).toBe(snapshot);
    expectDegraded(snapshot);
    expect(signal()?.aborted).toBe(true);
    expect(cancel).toHaveBeenCalledTimes(1);

    const recovered = await getProductionStatus();
    expect(target).toHaveBeenCalledTimes(2);
    if (source === 'build-info') {
      expect(recovered.projects[0]?.probe).toMatchObject({
        state: 'live',
        sha: SHA,
      });
    } else {
      expect(recovered.main?.sha).toBe(SHA);
    }
    expect(await getProductionStatus()).toBe(recovered);
    expect(target).toHaveBeenCalledTimes(2);
  }, 3000);

  it('aborts mid-stream when cumulative bytes exceed the cap', async () => {
    const cancel = vi.fn();
    let chunks = 0;
    const { signal } = stubFetch(
      new Response(
        new ReadableStream<Uint8Array>(
          {
            pull(controller) {
              if (chunks === 2) return;
              controller.enqueue(new Uint8Array(chunks++ === 0 ? limit : 1));
            },
            cancel,
          },
          { highWaterMark: 0 }
        )
      )
    );
    const { getProductionStatus } = await import('./production-status.server');

    expectDegraded(await getProductionStatus());
    expect(chunks).toBe(2);
    expect(signal()?.aborted).toBe(true);
    expect(cancel).toHaveBeenCalledTimes(1);
  }, 3000);
});
