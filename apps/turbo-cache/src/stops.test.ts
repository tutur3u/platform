import { describe, expect, it } from 'vitest';
import config from '../cloudflare.config';
import { HOST } from './identity';
import { ASSERTION } from './machines';
import {
  claimsFor,
  createFixture,
  machineClaims,
  machinesFor,
  RUN,
  SNAPSHOT,
  sign,
} from './test-fakes';

const STOP = `https://${HOST}/v1/stops/type-check`;

async function start(env: object = {}) {
  const f = await createFixture({
    env: { TURBO_CACHE_MACHINES: machinesFor(), ...env },
  });
  const assertion = () => sign(machineClaims(f.now()));
  return {
    ...f,
    machine: async (method = 'GET') =>
      f.send(`https://${HOST}${SNAPSHOT}`, {
        method,
        headers: { [ASSERTION]: await assertion() },
      }),
    asMachine: async (method: string) =>
      f.send(STOP, { method, headers: { [ASSERTION]: await assertion() } }),
    stop: async (runId: number, claims = {}, method = 'PUT') =>
      f.send(STOP, {
        method,
        token: await sign({ ...claimsFor(runId, f.now()), ...claims }),
      }),
    clear: (run: unknown) =>
      f.admin('stops/type-check', { action: 'clear', run }),
    state: async () =>
      (await f.admin('stops/type-check', undefined, 'GET')).json(),
  };
}

const denied = (response: Response) =>
  response.headers.get('x-turbo-cache-denied');

describe('the stop main sends', () => {
  it('ends every read by machines at once and leaves main alone', async () => {
    const f = await start();
    await f.put(RUN, 'signed-bytes');
    expect((await f.machine()).status).toBe(200);
    expect((await f.stop(RUN + 1)).status).toBe(200);
    for (const method of ['GET', 'HEAD']) {
      const response = await f.machine(method);
      expect(response.status).toBe(404);
      expect(denied(response)).toBe('stopped');
    }
    // A refused machine must not pause main's own reads.
    expect((await f.get()).status).toBe(200);
    expect(f.bucket.ops).toEqual({ get: 2, put: 1 });
  });

  it('survives restarts, time and newer results', async () => {
    const f = await start();
    await f.stop(RUN);
    await f.put(RUN + 1);
    f.restart();
    f.at('2026-11-20T00:00:00Z');
    await f.put(RUN + 2);
    expect(denied(await f.machine())).toBe('stopped');
  });

  it('works while the budget is stopped or uploads are off', async () => {
    const f = await start({ TURBO_CACHE_MODE: 'read-only' });
    await f.admin('fence', { action: 'trip' });
    expect((await f.stop(RUN)).status).toBe(200);
    expect(await f.state()).toMatchObject({ run: RUN });
  });

  it('is accepted from main only', async () => {
    const f = await start();
    const pull = { event_name: 'pull_request', ref: 'refs/pull/1/merge' };
    expect((await f.stop(RUN, pull)).status).toBe(401);
    expect((await f.stop(RUN, { run_attempt: '2' })).status).toBe(401);
    expect((await f.asMachine('PUT')).status).toBe(401);
    for (const method of ['GET', 'HEAD'])
      expect((await f.asMachine(method)).status).toBe(405);
    for (const method of ['GET', 'DELETE', 'POST'])
      expect((await f.stop(RUN, {}, method)).status).toBe(405);
    expect(f.counter.fetches).toBe(0);
  });

  it('reports a stop that was not recorded', async () => {
    const off = await start({ TURBO_CACHE_MODE: 'off' });
    expect((await off.stop(RUN)).status).toBe(503);
    const f = await start({
      BUDGET: {
        idFromName: () => 'global',
        get: () => ({ fetch: () => Promise.reject(new Error('down')) }),
      },
    });
    expect((await f.stop(RUN)).status).toBe(503);
  });

  it('refuses machines when the record is damaged', async () => {
    const f = await start();
    await f.put(RUN);
    await f.storage.put('stop-v1-type-check', { run: 'x' });
    expect((await f.machine()).status).toBe(404);
  });
});

describe('clearing a stop', () => {
  it('takes an operator who names the run that caused it', async () => {
    const f = await start();
    await f.stop(RUN);
    await f.stop(RUN + 5);
    // An older run that reports late changes nothing.
    await f.stop(RUN + 1);
    expect(await f.state()).toMatchObject({ run: RUN + 5 });
    for (const run of [undefined, 0, 'x'])
      expect((await f.clear(run)).status).toBe(400);
    expect((await f.clear(RUN)).status).toBe(409);
    const stranger = await f.send(
      'https://operator.invalid/admin/stops/type-check',
      {
        method: 'POST',
        token: 'x'.repeat(48),
        body: JSON.stringify({ action: 'clear', run: RUN + 5 }),
      }
    );
    expect(stranger.status).toBe(401);
    expect(denied(await f.machine())).not.toBe(null);
    expect((await f.clear(RUN + 5)).status).toBe(200);
    expect(await f.state()).toMatchObject({ run: null });
    // The same approval does not work twice.
    expect((await f.clear(RUN + 5)).status).toBe(409);
  });

  it('serves only results stored afterwards', async () => {
    const f = await start();
    await f.put(RUN, 'contradicted');
    await f.stop(RUN + 1);
    await f.put(RUN + 2, 'during');
    await f.clear(RUN + 1);
    expect(denied(await f.machine())).toBe('empty');
    await f.put(RUN + 3, 'afterwards');
    expect(await (await f.machine()).text()).toBe('afterwards');
  });

  it('knows only the listed families', async () => {
    const f = await start();
    for (const family of ['other', 'constructor'])
      expect((await f.admin(`stops/${family}`, undefined, 'GET')).status).toBe(
        404
      );
  });
});

describe('limits for machines', () => {
  it('serves no result older than 24 hours, though main still can', async () => {
    const f = await start({ TURBO_CACHE_TTL_DAYS: '7' });
    await f.put(RUN);
    f.at('2026-10-24T00:00:00Z');
    expect((await f.machine()).status).toBe(200);
    f.at('2026-10-24T00:00:00.001Z');
    expect((await f.machine()).status).toBe(404);
    expect((await f.machine('HEAD')).status).toBe(404);
    expect((await f.get()).status).toBe(200);
  });

  // A declared secret would have to exist before any deployment succeeds.
  it('does not need the list of machines for a deployment', () => {
    const text = JSON.stringify(config);
    expect(text).toContain('TURBO_CACHE_ADMIN_TOKEN_SHA256');
    expect(text).not.toContain('TURBO_CACHE_MACHINES');
  });
});
