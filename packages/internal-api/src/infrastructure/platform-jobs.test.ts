import { expect, it, vi } from 'vitest';
import { InternalApiError } from '../client';
import { listPlatformJobs, resumePlatformJob } from './platform-jobs';

function options(body: unknown, init?: ResponseInit) {
  const fetchMock = vi.fn(async () => Response.json(body, init));
  return {
    fetchMock,
    options: {
      baseUrl: 'https://web.test',
      fetch: fetchMock as unknown as typeof fetch,
    },
  };
}

it('reads the jobs without a cache', async () => {
  const { fetchMock, options: client } = options({ jobs: [{ id: 'job-a' }] });
  expect(await listPlatformJobs(client)).toEqual([{ id: 'job-a' }]);
  expect(fetchMock).toHaveBeenCalledWith(
    'https://web.test/api/v1/cron-control/jobs',
    expect.objectContaining({ cache: 'no-store' })
  );
});

it('sends a resume once, also when the answer names a wait', async () => {
  const { fetchMock, options: client } = options(
    { error: 'unavailable' },
    { headers: { 'retry-after': '1' }, status: 503 }
  );
  await expect(resumePlatformJob('job-a', client)).rejects.toMatchObject({
    message: 'unavailable',
    status: 503,
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock).toHaveBeenCalledWith(
    'https://web.test/api/v1/cron-control/jobs/job-a/resume',
    expect.objectContaining({ method: 'POST' })
  );
});

it('keeps the reason when a fresh second factor is needed', async () => {
  const { options: client } = options(
    { error: 'mfa_required', maxAgeSeconds: 900 },
    { status: 401 }
  );
  const failure = resumePlatformJob('job-a', client);
  await expect(failure).rejects.toBeInstanceOf(InternalApiError);
  await expect(failure).rejects.toMatchObject({ message: 'mfa_required' });
});
