import { describe, expect, it, vi } from 'vitest';
import { HOST } from './identity';
import { ASSERTION, identifyMachine, readMachines } from './machines';
import {
  AUDIENCE,
  CLIENT,
  claimsFor,
  createFixture,
  FakeLimiter,
  machineClaims,
  machinesFor,
  RUN,
  SNAPSHOT,
  sign,
  TAG,
  testKeys,
} from './test-fakes';

const now = new Date('2026-10-23T00:00:00Z');
const seconds = now.getTime() / 1000;
const none = { get: 0, put: 0 };

async function check(
  change: Record<string, unknown> = {},
  options: { header?: Record<string, unknown>; at?: Date; raw?: string } = {}
) {
  const token = await sign(
    { ...machineClaims(now), ...change },
    options.header
  );
  return identifyMachine(
    token,
    readMachines(options.raw ?? machinesFor()),
    () => testKeys,
    options.at ?? now
  );
}

describe('machine identity', () => {
  it('accepts a listed machine and names it', async () => {
    expect(await check()).toBe('server');
    expect(await check({ aud: AUDIENCE })).toBe('server');
  });

  const refused: [string, Record<string, unknown>][] = [
    ['another team', { iss: 'https://other.cloudflareaccess.com' }],
    ['another application', { aud: ['b'.repeat(64)] }],
    ['several applications', { aud: [AUDIENCE, 'b'.repeat(64)] }],
    ['no application', { aud: [] }],
    ['another service token', { common_name: `${'2'.repeat(32)}.access` }],
    ['no service token', { common_name: undefined }],
    ['a person', { sub: 'someone', email: 'a@example.com' }],
    ['a missing subject', { sub: undefined }],
    ['a session token', { type: 'org' }],
    ['an expired assertion', { exp: seconds - 60 }],
    ['a future assertion', { iat: seconds + 60, exp: seconds + 120 }],
    ['a future start', { nbf: seconds + 60 }],
    ['a very long assertion', { exp: seconds + 25 * 60 * 60 }],
    ['no expiry', { exp: undefined }],
    ['no issue time', { iat: undefined }],
  ];
  for (const [name, change] of refused)
    it(`refuses ${name}`, async () => {
      expect(await check(change)).toBeNull();
    });

  it('refuses other algorithms, unknown keys and changed content', async () => {
    for (const header of [
      { alg: 'none', kid: 'test-key' },
      { alg: 'HS256', kid: 'test-key' },
      { alg: 'RS256', kid: 'other' },
    ])
      expect(await check({}, { header })).toBeNull();
    const [head, , signature] = (await sign(machineClaims(now))).split('.');
    const other = await sign({ ...machineClaims(now), exp: seconds + 61 });
    const access = readMachines(machinesFor());
    for (const token of [
      `${head}.${other.split('.')[1]}.${signature}`,
      `${head}.${other.split('.')[1]}.`,
      'a.b.c',
      'x'.repeat(9000),
      null,
    ])
      expect(
        await identifyMachine(token, access, () => testKeys, now)
      ).toBeNull();
  });

  it('stops at the end date of the machine', async () => {
    const at = new Date('2026-12-01T00:00:00Z');
    const later = at.getTime() / 1000;
    expect(await check({ iat: later, exp: later + 60 }, { at })).toBeNull();
  });

  it('looks up no key for an unlisted caller', async () => {
    const keys = vi.fn(testKeys);
    const token = await sign({ ...machineClaims(now), common_name: 'x' });
    await identifyMachine(token, readMachines(machinesFor()), () => keys, now);
    expect(keys).not.toHaveBeenCalled();
  });
});

describe('machine list', () => {
  it('is empty unless it is complete and valid', () => {
    expect(readMachines(machinesFor())?.machines.size).toBe(1);
    const entry = JSON.parse(machinesFor()).machines[0];
    for (const raw of [
      undefined,
      '',
      '{',
      'x'.repeat(9000),
      machinesFor({ team: 'example.com/' }),
      machinesFor({ audience: 'short' }),
      machinesFor({ machines: {} }),
      machinesFor({ machines: [entry, entry] }),
      machinesFor({ machines: [entry, { ...entry, name: 'other' }] }),
      machinesFor({}, { client: 'x' }),
      machinesFor({}, { name: 'Server 1' }),
      machinesFor({}, { until: undefined }),
      machinesFor({}, { until: '2026-02-31' }),
      machinesFor({}, { until: '2026-09-30' }),
      // 91 days
      machinesFor({}, { until: '2026-12-31' }),
    ])
      expect(readMachines(raw)).toBeNull();
    expect(
      readMachines(machinesFor({}, { until: '2026-12-30' }))
    ).not.toBeNull();
  });
});

describe('reads by machines', () => {
  const start = async (env: object = {}) => {
    const f = await createFixture({
      env: { TURBO_CACHE_MACHINES: machinesFor(), ...env },
    });
    const send = async (init: RequestInit = {}, claims = {}) =>
      f.send(`https://${HOST}${SNAPSHOT}`, {
        ...init,
        headers: {
          [ASSERTION]: await sign({ ...machineClaims(f.now()), ...claims }),
          ...init.headers,
        },
      });
    return { ...f, machine: send };
  };

  it('serves the newest main snapshot for GET and its headers for HEAD', async () => {
    const f = await start();
    await f.put(RUN, 'signed-bytes');
    const response = await f.machine();
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('signed-bytes');
    expect(response.headers.get('x-snapshot-run')).toBe(String(RUN));
    const head = await f.machine({ method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(head.headers.get('x-artifact-tag')).toBe(TAG);
    expect(await head.text()).toBe('');
    expect(f.bucket.ops).toEqual({ get: 2, put: 1 });
  });

  it('refuses every write and other method without storage work', async () => {
    const f = await start();
    for (const method of ['PUT', 'POST', 'DELETE', 'PATCH']) {
      const response = await f.machine({
        method,
        body: 'x',
        headers: { 'content-length': '1', 'x-artifact-tag': TAG },
      });
      expect([401, 405]).toContain(response.status);
    }
    expect(f.bucket.ops).toEqual(none);
    expect(f.counter.fetches).toBe(0);
  });

  it('serves nobody without a list, and nobody who is not on it', async () => {
    const unset = await start({ TURBO_CACHE_MACHINES: undefined });
    expect((await unset.machine()).status).toBe(401);
    const f = await start();
    const upload = { common_name: `${'2'.repeat(32)}.access` };
    expect((await f.machine({}, upload)).status).toBe(401);
    expect(f.counter.fetches).toBe(0);
    expect(f.bucket.ops).toEqual(none);
  });

  it('does not let one identity stand in for the other', async () => {
    const f = await start();
    const assertion = await sign(machineClaims(f.now()));
    // A machine assertion is not a GitHub identity.
    const asJob = await f.send(`https://${HOST}${SNAPSHOT}`, {
      token: assertion,
    });
    expect(asJob.status).toBe(401);
    // Nor is a GitHub identity a machine assertion.
    const asMachine = await f.send(`https://${HOST}${SNAPSHOT}`, {
      headers: { [ASSERTION]: await sign(claimsFor(RUN, f.now())) },
    });
    expect(asMachine.status).toBe(401);
    expect(f.counter.fetches).toBe(0);
  });

  it('stays off with the service and has its own rate limit', async () => {
    const off = await start({ TURBO_CACHE_MODE: 'off' });
    expect((await off.machine()).status).toBe(503);
    const f = await start({ REQUEST_LIMITER: new FakeLimiter(1) });
    expect((await f.machine()).status).toBe(404);
    expect((await f.machine()).status).toBe(429);
    expect(f.counter.fetches).toBe(1);
  });

  it('never names the client in an answer', async () => {
    const f = await start();
    const response = await f.machine();
    const text =
      JSON.stringify([...response.headers]) + (await response.text());
    expect(text).not.toContain(CLIENT);
  });
});
