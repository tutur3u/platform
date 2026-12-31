import { describe, expect, it, vi } from 'vitest';
import { emptyState } from './budget';
import type { CacheMode } from './config';
import { HOST } from './identity';
import { SPEND_KEY } from './spend';
import {
  claimsFor,
  createFixture,
  FakeLimiter,
  RUN,
  sign,
  SNAPSHOT,
  TAG,
} from './test-fakes';

const START = '2026-10-30T23:59:30.000Z';
const denied = (response: Response) =>
  response.headers.get('x-turbo-cache-denied');
const none = { get: 0, put: 0 };

describe('addresses and sign-in', () => {
  it('serves nothing and touches no storage while off', async () => {
    const f = await createFixture({ env: { TURBO_CACHE_MODE: undefined } });
    expect((await f.get()).status).toBe(503);
    expect((await f.put()).status).toBe(503);
    expect(f.bucket.ops).toEqual(none);
    expect(f.counter.fetches).toBe(0);
  });

  it('stores a main snapshot and serves it to later main runs', async () => {
    const f = await createFixture();
    const put = await f.put(RUN, 'signed-bytes');
    expect(put.status).toBe(201);
    expect(put.headers.has('x-turbo-cache-spend')).toBe(false);
    expect([...f.bucket.objects.keys()]).toEqual([`v2/type-check/${RUN}`]);
    for (const run of [RUN, RUN + 1]) {
      const response = await f.get(run);
      expect(response.status).toBe(200);
      expect(response.headers.get('x-artifact-tag')).toBe(TAG);
      expect(response.headers.get('content-length')).toBe('12');
      expect(response.headers.get('x-snapshot-run')).toBe(String(RUN));
      expect(await response.text()).toBe('signed-bytes');
    }
    // One reservation, one publication and one admission per read.
    expect(f.counter.fetches).toBe(4);
    expect(f.bucket.ops).toEqual({ get: 2, put: 1 });
    expect(f.bucket.controlOps).toEqual(none);
  });

  it('knows no method but GET and PUT', async () => {
    const f = await createFixture();
    for (const method of ['POST', 'DELETE', 'HEAD', 'PATCH']) {
      const response = await f.send(`https://${HOST}${SNAPSHOT}`, {
        method,
        token: await sign(claimsFor(RUN, f.now())),
        ...(method === 'HEAD' ? {} : { body: 'x' }),
      });
      expect(response.status).toBe(405);
    }
    expect(f.bucket.ops).toEqual(none);
    expect(f.counter.fetches).toBe(0);
  });

  it('refuses strangers and stored tokens before any budget work', async () => {
    const old = 'main-token-0123456789abcdefghijklmnopqrstuvwxyz';
    const { sha256Hex } = await import('./auth');
    const f = await createFixture({
      env: {
        TURBO_CACHE_TOKENS: JSON.stringify([
          {
            id: 'ci',
            sha256: await sha256Hex(old),
            read: ['main'],
            write: 'main',
          },
        ]),
      } as object,
    });
    const pull = await sign({
      ...claimsFor(RUN, f.now()),
      event_name: 'pull_request',
      ref: 'refs/pull/12/merge',
    });
    for (const token of [undefined, old, pull])
      for (const method of ['GET', 'PUT'])
        expect(
          (
            await f.send(`https://${HOST}${SNAPSHOT}`, {
              method,
              token,
              ...(method === 'PUT' ? { body: 'x' } : {}),
            })
          ).status
        ).toBe(401);
    expect(f.counter.fetches).toBe(0);
    expect(f.bucket.ops).toEqual(none);
  });

  it('knows only the listed snapshot names and hosts', async () => {
    const f = await createFixture();
    const token = await sign(claimsFor(RUN, f.now()));
    for (const url of [
      `https://${HOST}/v8/artifacts/0123456789abcdef`,
      `https://${HOST}/v1/snapshots/constructor`,
      `https://${HOST}/v1/snapshots/type-check/1`,
      `https://other.invalid${SNAPSHOT}`,
    ])
      expect((await f.send(url, { token })).status).toBe(404);
    expect(f.counter.fetches).toBe(0);
  });

  it('limits each run before the budget', async () => {
    const f = await createFixture({
      env: { REQUEST_LIMITER: new FakeLimiter(1) },
    });
    expect((await f.get()).status).toBe(404);
    expect((await f.get()).status).toBe(429);
    expect(f.counter.fetches).toBe(1);
  });
});

describe('uploads', () => {
  it('requires a length, a signature and the size limit', async () => {
    const f = await createFixture({
      env: { TURBO_CACHE_MAX_ARTIFACT_BYTES: '8' },
    });
    const status = async (body: string, headers = {}) =>
      (await f.put(RUN, body, headers)).status;
    expect(await status('x', { 'content-length': '' })).toBe(411);
    expect(await status('x', { 'x-artifact-tag': '' })).toBe(400);
    expect(await status('x', { 'x-artifact-tag': 'c2ln' })).toBe(400);
    expect(await status('123456789')).toBe(413);
    expect(f.counter.fetches).toBe(0);
    expect(f.bucket.ops).toEqual(none);
  });

  it('refuses writes in read-only mode', async () => {
    const f = await createFixture({ env: { TURBO_CACHE_MODE: 'read-only' } });
    expect((await f.put()).status).toBe(403);
    expect(f.counter.fetches).toBe(0);
  });

  it('stores one run once, across parallel requests and restarts', async () => {
    const f = await createFixture();
    const racing = await Promise.all([f.put(), f.put(), f.put()]);
    expect(racing.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    f.restart();
    const again = await f.put(RUN, 'other');
    expect(again.status).toBe(409);
    expect(denied(again)).toBe('not-newer');
    expect(await (await f.get()).text()).toBe('x');
    expect(f.bucket.ops.put).toBe(1);
    expect(await f.stored()).toMatchObject({ dailyClassA: 1 });
  });

  it('never replaces an object that already exists in storage', async () => {
    const f = await createFixture();
    await f.bucket.put(`v2/type-check/${RUN}`, 'first');
    expect((await f.put(RUN, 'second')).status).toBe(409);
    const kept = f.bucket.objects.get(`v2/type-check/${RUN}`);
    expect(new TextDecoder().decode(kept?.bytes)).toBe('first');
    expect((await f.get()).status).toBe(404);
  });

  it('keeps the newest run as the one readers get', async () => {
    const f = await createFixture();
    expect((await f.put(RUN + 2, 'newer')).status).toBe(201);
    expect((await f.put(RUN + 1, 'older')).status).toBe(409);
    expect(await (await f.get()).text()).toBe('newer');
  });

  it('does not offer a snapshot whose storage failed', async () => {
    const f = await createFixture();
    await f.put(RUN, 'good');
    vi.spyOn(f.bucket, 'put').mockResolvedValueOnce(null);
    expect((await f.put(RUN + 1, 'lost')).status).toBe(409);
    expect(await (await f.get()).text()).toBe('good');
  });
});

describe('reads', () => {
  it('answers an empty cache without an R2 operation or a charge', async () => {
    const f = await createFixture();
    const before = await f.stored();
    const response = await f.get();
    expect(response.status).toBe(404);
    expect(denied(response)).toBe('empty');
    expect(f.bucket.ops).toEqual(none);
    expect(await f.stored()).toEqual(before);
    // The answer describes the entry and must not pause later readers.
    await f.put();
    expect((await f.get()).status).toBe(200);
  });

  it('treats an old snapshot as a miss', async () => {
    const f = await createFixture({ env: { TURBO_CACHE_TTL_DAYS: '2' } });
    await f.put();
    f.at('2026-10-25T00:00:01Z');
    expect((await f.get()).status).toBe(404);
  });
});

describe('spending stop', () => {
  const cent = 10_000_000;

  it('warns the upload job, then stops every read and write', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const f = await createFixture();
    await f.put(RUN);
    await f.storage.put(SPEND_KEY, { month: '2026-10', nanos: 1000 * cent });
    const warned = await f.put(RUN + 1);
    expect(warned.status).toBe(201);
    expect(warned.headers.get('x-turbo-cache-spend')).toBe('warning');
    warn.mockRestore();

    await f.storage.put(SPEND_KEY, {
      month: '2026-10',
      nanos: 1500 * cent - 1,
    });
    const ops = { ...f.bucket.ops };
    expect(denied(await f.put(RUN + 2))).toBe('fenced');
    f.restart();
    expect(denied(await f.get())).toBe('fenced');
    expect(f.bucket.ops).toEqual(ops);
    expect((await f.stored())?.fence).toMatchObject({
      tripped: true,
      reason: 'monthly-spend',
    });
  });

  it('stays stopped in a new month until an operator approves', async () => {
    const f = await createFixture({ env: { TURBO_CACHE_STOP_CENTS: '1' } });
    await f.storage.put(SPEND_KEY, { month: '2026-10', nanos: cent - 1 });
    expect(denied(await f.put())).toBe('fenced');
    expect((await f.reset()).status).toBe(409);
    f.at('2026-11-01T00:00:00Z');
    f.restart();
    expect(denied(await f.put())).toBe('fenced');
    expect((await f.reset()).status).toBe(200);
    f.restart();
    expect((await f.put()).status).toBe(201);
  });

  it('charges storage, operations and requests, and refuses damaged records', async () => {
    const f = await createFixture();
    await f.put(RUN, 'x'.repeat(2000));
    expect(await f.storage.get(SPEND_KEY)).toEqual({
      month: '2026-10',
      nanos: 10_000 + 4_500 + 38,
    });
    await f.get();
    expect(await f.storage.get(SPEND_KEY)).toMatchObject({ nanos: 24_898 });
    for (const value of [
      null,
      { month: '2026-10', nanos: -1 },
      { month: '2026-11', nanos: 0 },
    ]) {
      await f.storage.put(SPEND_KEY, value);
      f.restart();
      expect(denied(await f.get())).toBe('budget_unavailable');
      expect(await f.storage.get(SPEND_KEY)).toEqual(value);
    }
  });
});

describe('durable budget across restarts and modes', () => {
  it('keeps usage and an operator stop through off, on and a new day', async () => {
    const f = await createFixture({ at: START });
    await f.put();
    expect((await f.admin('fence', { action: 'trip' })).status).toBe(200);
    const stopped = await f.stored();
    for (const mode of ['off', 'read-write'] as CacheMode[]) {
      f.env.TURBO_CACHE_MODE = mode;
      f.restart();
      expect((await f.put(RUN + 1)).status).toBe(503);
      expect(await f.stored()).toEqual(stopped);
    }
    f.at('2026-10-31T00:00:00.000Z');
    f.restart();
    expect(denied(await f.get())).toBe('fenced');
    expect((await f.reset()).status).toBe(200);
    f.restart();
    expect((await f.put(RUN + 1)).status).toBe(201);
    expect(await f.stored()).toMatchObject({
      dailyClassA: 1,
      monthlyClassA: 2,
    });
  });

  it('pauses writes at the daily cap, asks once per instance and resumes', async () => {
    const f = await createFixture({ env: { TURBO_CACHE_DAILY_CLASS_A: '1' } });
    expect((await f.put(RUN)).status).toBe(201);
    expect(denied(await f.put(RUN + 1))).toBe('daily-class-a');
    const calls = f.counter.fetches;
    expect(denied(await f.put(RUN + 2))).toBe('paused');
    expect(f.counter.fetches).toBe(calls);
    expect((await f.get()).status).toBe(200);
    const writes = vi.spyOn(f.storage, 'put');
    for (let i = 0; i < 12; i++) {
      f.restart();
      expect((await f.put(RUN + 3)).status).toBe(503);
    }
    expect(f.counter.fetches).toBe(calls + 1 + 12);
    expect(writes).not.toHaveBeenCalled();
    f.at('2026-10-24T00:00:00Z');
    expect((await f.put(RUN + 4)).status).toBe(201);
  });

  it('keeps the last monthly admission fenced into the next month', async () => {
    const f = await createFixture({
      at: START,
      env: { TURBO_CACHE_MONTHLY_CLASS_A_FENCE: '1' },
    });
    expect((await f.put()).status).toBe(201);
    f.at('2026-11-01T00:00:00.000Z');
    f.restart();
    expect(denied(await f.get())).toBe('fenced');
    expect((await f.reset()).status).toBe(409);
    expect(f.bucket.ops).toEqual({ get: 0, put: 1 });
  });

  it('keeps a reservation whose reply was lost and never retries it', async () => {
    const f = await createFixture();
    const transaction = f.storage.transaction.bind(f.storage);
    const spy = vi
      .spyOn(f.storage, 'transaction')
      .mockImplementationOnce(async (callback) => {
        await transaction(callback);
        throw new Error('reply lost after commit');
      });
    expect(denied(await f.put())).toBe('budget_unavailable');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(f.bucket.ops.put).toBe(0);
    expect(await f.stored()).toMatchObject({ dailyClassA: 1 });
    f.restart();
    expect(denied(await f.put())).toBe('not-newer');
    expect((await f.get()).status).toBe(404);
  });

  it('refuses without a budget, with a failing one and with future state', async () => {
    const missing = await createFixture({ budget: null });
    expect(denied(await missing.put())).toBe('budget_unavailable');
    expect(missing.storage.values.size).toBe(0);

    const future = emptyState(new Date('2026-10-24T00:00:00.000Z'));
    const ahead = await createFixture({ budget: future });
    expect(denied(await ahead.put())).toBe('budget_unavailable');
    expect(await ahead.stored()).toEqual(future);

    const failing = await createFixture();
    vi.spyOn(failing.storage, 'put').mockRejectedValue(new Error('down'));
    expect(denied(await failing.put())).toBe('budget_unavailable');
    for (const f of [missing, ahead, failing])
      expect(f.bucket.ops).toEqual(none);
  });
});
