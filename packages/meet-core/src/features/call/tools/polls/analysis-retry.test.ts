import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  ANALYSIS_RETRY_AFTER_MS,
  isTransientAnalysisFailure,
  withTransientRetry,
} from './analysis-retry';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const failure = (status: number) => Object.assign(new Error('x'), { status });

it('retries a gateway or provider outage once after 1.5 seconds', async () => {
  const run = vi
    .fn()
    .mockRejectedValueOnce(failure(503))
    .mockResolvedValueOnce({ analyzed: true });
  const result = withTransientRetry(run);
  await vi.advanceTimersByTimeAsync(ANALYSIS_RETRY_AFTER_MS - 1);
  expect(run).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  await expect(result).resolves.toEqual({ analyzed: true });
  expect(run).toHaveBeenCalledTimes(2);
});

it('reports a second outage without a third try', async () => {
  const run = vi.fn().mockRejectedValue(failure(502));
  const result = withTransientRetry(run);
  const settled = expect(result).rejects.toMatchObject({ status: 502 });
  await vi.advanceTimersByTimeAsync(ANALYSIS_RETRY_AFTER_MS);
  await settled;
  expect(run).toHaveBeenCalledTimes(2);
});

it('never retries refusals, a busy lease or other failures', async () => {
  for (const status of [400, 401, 402, 403, 409, 429, 500]) {
    expect(isTransientAnalysisFailure(failure(status))).toBe(false);
    const run = vi.fn().mockRejectedValue(failure(status));
    await expect(withTransientRetry(run)).rejects.toMatchObject({ status });
    expect(run).toHaveBeenCalledTimes(1);
  }
  expect(isTransientAnalysisFailure(undefined)).toBe(false);
  expect(isTransientAnalysisFailure(failure(504))).toBe(true);
});

it('hands the room’s busy refusal straight back with its wait hint', async () => {
  const busy = Object.assign(new Error('Room action is unavailable'), {
    status: 409,
    code: 'POLL_ANALYSIS_BUSY',
    retryAfter: 42,
  });
  const run = vi.fn().mockRejectedValue(busy);
  await expect(withTransientRetry(run)).rejects.toBe(busy);
  await vi.advanceTimersByTimeAsync(ANALYSIS_RETRY_AFTER_MS * 2);
  expect(run).toHaveBeenCalledTimes(1);
});
