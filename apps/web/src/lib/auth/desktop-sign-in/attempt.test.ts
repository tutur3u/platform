import { randomBytes } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { currentAttempt, readAttempt } from './attempt';
import { PAGE_TTL_SECONDS } from './config';
import { readPageValues } from './request';

const db = vi.hoisted(() => ({ get: vi.fn(), eval: vi.fn() }));
vi.mock('@tuturuuu/utils/upstash-rest', () => ({
  getUpstashRatelimitRedisClient: async () => db,
}));
vi.mock('./channels', () => ({
  channelNames: ['dev', 'stable'],
  channels: { dev: { versions: ['1'] }, stable: { versions: [] } },
}));

const digest = () => randomBytes(32).toString('base64url');
const values = {
  attempt: digest(),
  installation: digest(),
  challenge: digest(),
  state: digest(),
  port: 50123,
  startedAt: Date.now(),
  version: '1',
  channel: 'dev',
};
const { attempt, startedAt } = values;

it('accepts only one opaque handle in the browser', () => {
  const query = new URLSearchParams({ attempt });
  expect(readPageValues(query)).toEqual({ attempt });
  for (const [name, value] of Object.entries(values)) {
    const changed = new URLSearchParams(query);
    changed.append(name, String(value));
    expect(readPageValues(changed)).toBeNull();
  }
  expect(readPageValues(new URLSearchParams())).toBeNull();
});

it('requires a live, approved record for this exact handle', () => {
  const end = startedAt + PAGE_TTL_SECONDS * 1000;
  expect(currentAttempt(values, attempt, end - 1)).toEqual(values);
  expect(currentAttempt(values, attempt, end)).toBeNull();
  expect(currentAttempt(values, attempt, startedAt - 1)).toBeNull();
  expect(currentAttempt(values, digest(), startedAt)).toBeNull();
  for (const change of [
    { channel: 'unknown' },
    { channel: 'stable' },
    { version: '2' },
    { installation: null },
    { port: 80 },
    { port: '50123' },
    { redirect: 'https://example.org' },
  ]) {
    expect(
      currentAttempt({ ...values, ...change }, attempt, startedAt)
    ).toBeNull();
  }
});

it('reads without consuming, then claims once and refuses a missing store', async () => {
  db.get.mockResolvedValueOnce(values).mockRejectedValueOnce(new Error());
  db.eval
    .mockResolvedValueOnce(JSON.stringify(values))
    .mockResolvedValueOnce(null);
  expect(await readAttempt(attempt)).toEqual(values);
  expect(db.eval).not.toHaveBeenCalled();
  expect(await readAttempt(attempt, true)).toEqual(values);
  expect(db.eval).toHaveBeenCalledWith(
    expect.stringContaining('GETDEL'),
    [db.get.mock.calls[0]?.[0]],
    []
  );
  expect(await readAttempt(attempt, true)).toBeNull();
  expect(await readAttempt(attempt)).toBeNull();
});
