import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { summarizeCandidateRuns } from './release-candidates';
import { getReleasePinBundles } from './release-pin-bundle.server';

const config = { origin: 'https://coordinator.example', token: 'operator' };
const shas = ['a', 'b'].map((c) => c.repeat(40));
const candidates = shas.map((sha) => summarizeCandidateRuns(sha, null));
const registration = (sha: string) => ({
  sha,
  runId: 5,
  runAttempt: 1,
  logsUrl: 'https://github.com/tutur3u/platform/actions/runs/5',
  registeredAt: 1,
  plan: [],
});
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status });

describe('getReleasePinBundles', () => {
  it('makes no call without coordinator config', async () => {
    const fetchImpl = vi.fn();
    const result = await getReleasePinBundles({
      actor: 'u',
      candidates,
      operator: true,
      config: null,
      fetchImpl,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result.fence.kind).toBe('unconfigured');
    expect(result.bundles.map((b) => b.registration.kind)).toEqual([
      'unconfigured',
      'unconfigured',
    ]);
  });
  it('reads status and one registration per candidate with GET only', async () => {
    const fetchImpl = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url.endsWith('/v1/ci/main'))
        return reply(200, { meta: { stopped: false } });
      if (url.endsWith(shas[0]!)) return reply(200, registration(shas[0]!));
      return reply(404, { error: 'NOT_FOUND' });
    });
    const result = await getReleasePinBundles({
      actor: 'user-1',
      candidates,
      operator: false,
      config,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    for (const [, init] of fetchImpl.mock.calls) {
      expect(init?.method).toBe('GET');
      expect(init?.body).toBeUndefined();
      const headers = (init?.headers ?? {}) as Record<string, string>;
      expect(headers['X-Deploy-Actor']).toBe('user-1');
    }
    expect(result.fence).toEqual({ kind: 'running' });
    expect(result.bundles.map((b) => b.registration.kind)).toEqual([
      'registered',
      'absent',
    ]);
    expect(result.bundles.every((b) => b.controls === null)).toBe(true);
  });
  it('does not read a 404 as absent when the token is unverified', async () => {
    const fetchImpl = vi.fn(async () => reply(404, { error: 'NOT_FOUND' }));
    const result = await getReleasePinBundles({
      actor: 'u',
      candidates,
      operator: true,
      config,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(result.fence).toEqual({ kind: 'unavailable', code: 'NOT_FOUND' });
    expect(result.bundles.map((b) => b.registration)).toEqual([
      { kind: 'unavailable', code: 'COORDINATOR_UNVERIFIED' },
      { kind: 'unavailable', code: 'COORDINATOR_UNVERIFIED' },
    ]);
  });
  it('fails closed on an unreachable coordinator', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('offline');
    });
    const result = await getReleasePinBundles({
      actor: 'u',
      candidates,
      operator: true,
      config,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(result.fence.kind).toBe('unavailable');
    expect(
      result.bundles.every(
        (b) =>
          b.registration.kind === 'unavailable' &&
          b.gates.every((gate) => gate.state !== 'pass')
      )
    ).toBe(true);
  });
});
