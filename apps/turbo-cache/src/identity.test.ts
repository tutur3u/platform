import { describe, expect, it, vi } from 'vitest';
import { createKeySource, identify } from './identity';
import { claimsFor, RUN, sign, testKeys } from './test-fakes';

const now = new Date('2026-10-23T00:00:00Z');
const seconds = now.getTime() / 1000;

async function check(
  change: Record<string, unknown> = {},
  header?: Record<string, unknown>
) {
  const token = await sign({ ...claimsFor(RUN, now), ...change }, header);
  return identify(`Bearer ${token}`, 'type-check', testKeys, now);
}

describe('GitHub identity', () => {
  it('accepts the main upload job', async () => {
    expect(await check()).toBe(RUN);
  });

  const workflow = (file: string, ref: string) =>
    `tutur3u/platform/.github/workflows/${file}@${ref}`;
  const main = 'refs/heads/main';
  const pull = 'refs/pull/12/merge';
  const refused: [string, Record<string, unknown>][] = [
    ['another issuer', { iss: 'https://example.com' }],
    ['another audience', { aud: 'https://example.com' }],
    ['an audience list', { aud: ['https://cache.tuturuuu.com'] }],
    ['another repository id', { repository_id: '1' }],
    ['a numeric repository id', { repository_id: 536896722 }],
    ['another repository name', { repository: 'someone/platform' }],
    ['another owner', { repository_owner_id: '1' }],
    ['a self-hosted runner', { runner_environment: 'self-hosted' }],
    ['a second attempt', { run_attempt: '2' }],
    ['a manual run', { event_name: 'workflow_dispatch' }],
    ['no environment', { environment: undefined }],
    ['another environment', { environment: 'production' }],
    ['another branch', { ref: 'refs/heads/feature' }],
    ['another caller', { workflow_ref: workflow('x.yaml', main) }],
    ['another job file', { job_workflow_ref: workflow('x.yaml', main) }],
    ['a malformed run', { run_id: '0' }],
    ['a numeric run', { run_id: RUN }],
    ['a main run of a pull request event', { event_name: 'pull_request' }],
    [
      'a pull request',
      {
        event_name: 'pull_request',
        ref: pull,
        workflow_ref: workflow('type-check.yaml', pull),
        job_workflow_ref: workflow('type-check.yaml', pull),
      },
    ],
    ['an expired token', { exp: seconds - 60 }],
    ['a future token', { nbf: seconds + 60 }],
    ['a future issue time', { iat: seconds + 60 }],
    ['an old issue time', { iat: seconds - 601 }],
    ['no expiry', { exp: undefined }],
    ['no start', { nbf: undefined }],
    ['no issue time', { iat: undefined }],
  ];
  for (const [name, change] of refused)
    it(`refuses ${name}`, async () => {
      expect(await check(change)).toBeNull();
    });

  it('refuses other algorithms, unknown keys and changed content', async () => {
    expect(await check({}, { alg: 'none', kid: 'test-key' })).toBeNull();
    expect(await check({}, { alg: 'HS256', kid: 'test-key' })).toBeNull();
    expect(await check({}, { alg: 'RS256', kid: 'other' })).toBeNull();
    const [head, , signature] = (await sign(claimsFor(RUN, now))).split('.');
    const other = (await sign(claimsFor(RUN + 1, now))).split('.')[1];
    for (const token of [
      `${head}.${other}.${signature}`,
      `${head}.${other}.`,
      'a.b.c',
      'x'.repeat(9000),
    ])
      expect(
        await identify(`Bearer ${token}`, 'type-check', testKeys, now)
      ).toBeNull();
    expect(await identify(null, 'type-check', testKeys, now)).toBeNull();
  });

  it('does not look up a key for a token that belongs elsewhere', async () => {
    const keys = vi.fn(testKeys);
    const token = await sign({
      ...claimsFor(RUN, now),
      repository_id: '1',
    });
    await identify(`Bearer ${token}`, 'type-check', keys, now);
    expect(keys).not.toHaveBeenCalled();
  });
});

describe('GitHub key list', () => {
  const list = (kid: string) => ({
    keys: [{ kid, kty: 'RSA', n: 'n', e: 'e' }],
  });

  it('fetches once for parallel callers and at most once a minute', async () => {
    let time = 0;
    const fetchList = vi.fn(async () => list('a'));
    const keys = createKeySource(fetchList, () => time);
    const found = await Promise.all([keys('a'), keys('a'), keys('b')]);
    expect(found.map(Boolean)).toEqual([true, true, false]);
    for (let i = 0; i < 20; i++) await keys(`invented-${i}`);
    expect(fetchList).toHaveBeenCalledTimes(1);
    time = 61_000;
    await keys('b');
    expect(fetchList).toHaveBeenCalledTimes(2);
  });

  it('survives a short outage but not an unlimited one', async () => {
    let time = 0;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetchList = vi.fn(async () => list('a'));
    const keys = createKeySource(fetchList, () => time);
    await keys('a');
    fetchList.mockRejectedValue(new Error('offline'));
    time = 30 * 60_000;
    expect(await keys('a')).not.toBeNull();
    time = 61 * 60_000;
    expect(await keys('a')).toBeNull();
    warn.mockRestore();
  });

  it('drops a key GitHub no longer lists', async () => {
    let time = 0;
    const fetchList = vi.fn(async () => list('a'));
    const keys = createKeySource(fetchList, () => time);
    await keys('a');
    fetchList.mockResolvedValue(list('b'));
    time = 11 * 60_000;
    expect(await keys('a')).toBeNull();
    expect(await keys('b')).not.toBeNull();
  });
});
