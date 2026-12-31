import { createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCredentialStore } from './credential-store';
import { runSharedCacheCommand, type SharedCacheDeps } from './shared-cache';
import {
  CacheUnusableError,
  fetchMainResults,
  SNAPSHOT_PUBLIC_KEYS,
  SNAPSHOT_URL,
  verifySnapshot,
} from './shared-cache-snapshot';
import { fetchMainStop } from './shared-cache-stop';

const NOW = Date.parse('2026-12-30T12:00:00Z');
const HOUR = 60 * 60 * 1000;
const RUN = 52_000_000_000;
const token = { id: `${'a'.repeat(32)}.access`, secret: 'b'.repeat(64) };
const machine = `v1-${'d'.repeat(64)}`;
const main = generateKeyPairSync('ed25519');
const other = generateKeyPairSync('ed25519');
const spki = (pair: typeof main) =>
  pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
const keys = [spki(main)];

const content = {
  version: 3,
  scope: 'main',
  family: 'type-check',
  run: RUN,
  commit: 'c'.repeat(40),
  // Checked an hour ago.
  expires: NOW + 71 * HOUR,
  files: {},
  tasks: {
    a: { workspace: 'apps/app', digest: 'e'.repeat(64), machine },
    b: { workspace: 'apps/old', digest: 'e'.repeat(64) },
    c: { workspace: '../outside', digest: 'e'.repeat(64), machine },
  },
};

function snapshot(changes: object = {}, pair = main) {
  const body = JSON.stringify({ ...content, ...changes });
  const signature = sign(null, Buffer.from(body), pair.privateKey).toString(
    'base64'
  );
  return Buffer.from(JSON.stringify({ index: { body, signature }, files: [] }));
}

describe('main results', () => {
  const read = (data: Buffer, run = RUN) =>
    verifySnapshot(data, run, { keys, now: NOW });

  it('reads the machine digests of signed results only', () => {
    expect({ ...read(snapshot()).results }).toEqual({ 'apps/app': machine });
    expect(read(snapshot()).commit).toBe(content.commit);
  });

  it('refuses another key, changed content and a missing signature', () => {
    expect(() => read(snapshot({}, other))).toThrow(/signature/);
    const { index } = JSON.parse(snapshot().toString());
    for (const changed of [
      { ...index, body: index.body.replace('apps/app', 'apps/web') },
      { ...index, signature: '' },
      { body: index.body },
    ])
      expect(() =>
        read(Buffer.from(JSON.stringify({ index: changed })))
      ).toThrow(/signature/);
    expect(() => read(Buffer.from('<html>'))).toThrow(CacheUnusableError);
    expect(() =>
      verifySnapshot(snapshot(), RUN, { keys: [], now: NOW })
    ).toThrow(/signature/);
  });

  it('refuses results of another run, kind or time', () => {
    expect(() => read(snapshot(), RUN + 1)).toThrow(/another kind/);
    for (const changes of [
      { version: 4 },
      { scope: 'pr-1' },
      { family: 'unit-tests-0' },
      { commit: 'main' },
    ])
      expect(() => read(snapshot(changes))).toThrow(/another kind/);
    // Main's signature holds for 72 hours, but a machine stops after 24.
    for (const expires of [NOW + 48 * HOUR, NOW, NOW + 73 * HOUR, undefined])
      expect(() => read(snapshot({ expires }))).toThrow(/too old/);
    const last = read(snapshot({ expires: NOW + 48 * HOUR + 1 }));
    expect(last.expires).toBe(NOW + 1);
  });

  it('asks the service once and never follows a redirect', async () => {
    const send = vi.fn(
      async () =>
        new Response(new Uint8Array(snapshot()), {
          headers: { 'x-snapshot-run': String(RUN) },
        })
    );
    await fetchMainResults(token, { fetch: send as never, keys, now: NOW });
    expect(send).toHaveBeenCalledTimes(1);
    const [url, init] = send.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(SNAPSHOT_URL);
    expect(init.redirect).toBe('manual');
    expect(init.method).toBeUndefined();
  });

  it('gives a plain reason without the token for every failure', async () => {
    const failures = [
      async () => new Response(null, { status: 302 }),
      async () => new Response(null, { status: 403 }),
      async () => new Response(null, { status: 404 }),
      async () => new Response(null, { status: 503 }),
      async () => {
        throw new Error(`bad header ${token.secret}`);
      },
    ];
    for (const send of failures) {
      const error = await fetchMainResults(token, {
        fetch: send as never,
        keys,
        now: NOW,
      }).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(CacheUnusableError);
      expect(String(error)).not.toContain(token.secret);
    }
  });

  it('knows readable keys of main and trusts no other', () => {
    expect(SNAPSHOT_PUBLIC_KEYS.length).toBeGreaterThan(0);
    for (const key of SNAPSHOT_PUBLIC_KEYS)
      expect(
        createPublicKey({
          key: Buffer.from(key, 'base64'),
          format: 'der',
          type: 'spki',
        }).asymmetricKeyType
      ).toBe('ed25519');
    expect(() => verifySnapshot(snapshot(), RUN, { now: NOW })).toThrow(
      /signature/
    );
  });

  it('says when main has stopped all reuse', async () => {
    const send = async () =>
      new Response(null, {
        status: 404,
        headers: { 'x-turbo-cache-denied': 'stopped' },
      });
    await expect(
      fetchMainResults(token, { fetch: send as never, keys, now: NOW })
    ).rejects.toThrow('main has stopped all reuse');
  });

  it('sends nothing while no key of main is known', async () => {
    const send = vi.fn();
    await expect(
      fetchMainResults(token, { fetch: send as never, keys: [] })
    ).rejects.toThrow(/no key of main/);
    expect(send).not.toHaveBeenCalled();
  });
});

describe("main's stop", () => {
  const artifact = (id: number, changes: object = {}) => ({
    expired: false,
    workflow_run: {
      id,
      head_branch: 'main',
      head_repository_id: 1,
      repository_id: 1,
      ...changes,
    },
  });
  const ask = (artifacts: object[], total = artifacts.length) =>
    fetchMainStop((async () =>
      Response.json({ artifacts, total_count: total })) as never);

  it('counts only unexpired artifacts of main itself', async () => {
    expect(await ask([])).toEqual({ state: 'none' });
    expect(await ask([artifact(1), artifact(2)])).toEqual({
      state: 'stopped',
      run: 2,
    });
    expect(
      await ask([
        artifact(3, { head_repository_id: 2 }),
        artifact(4, { head_branch: 'x' }),
        { ...artifact(5), expired: true },
      ])
    ).toEqual({ state: 'none' });
    expect(await ask([artifact(3, { head_branch: 'x' })], 101)).toMatchObject({
      state: 'unknown',
    });
  });

  it('says why GitHub gave no answer and sends no credential', async () => {
    const send = vi.fn(
      async () =>
        new Response(null, {
          status: 403,
          headers: {
            'x-ratelimit-remaining': '0',
            'x-ratelimit-reset': String(NOW / 1000),
          },
        })
    );
    expect(await fetchMainStop(send as never)).toEqual({
      state: 'unknown',
      reason: "GitHub's hourly request limit is used up until 12:00 UTC",
    });
    const [, init] = send.mock.calls[0] as unknown as [string, RequestInit];
    expect(Object.keys(init.headers ?? {})).toEqual(['accept']);
    expect(
      await fetchMainStop((async () => {
        throw new Error('down');
      }) as never)
    ).toMatchObject({ state: 'unknown' });
  });
});

describe('ttr cache', () => {
  let home: string;
  let output: string;
  let calls: { command: string; args: string[]; env: object; input?: string }[];
  let deps: SharedCacheDeps;

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'ttr-cache-'));
    mkdirSync(join(home, 'repo/scripts/ci'), { recursive: true });
    writeFileSync(join(home, 'repo/scripts/ci/turbo-machine-check.js'), '');
    output = '';
    calls = [];
    deps = {
      cwd: join(home, 'repo'),
      env: { PATH: '/usr/bin' },
      homeDir: home,
      hostname: 'server',
      now: () => NOW,
      platform: 'linux',
      readStdin: async () => `${token.id}\n${token.secret}\n`,
      fetchResults: async () => ({
        commit: content.commit,
        expires: content.expires,
        results: { 'apps/app': machine },
        run: RUN,
      }),
      fetchStop: async () => ({ state: 'none' }),
      spawn: (command, args, { env, input }) => {
        calls.push({ command, args, env, input });
        return 0;
      },
      write: (text) => {
        output += text;
      },
    };
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  const run = (line: string, changes: SharedCacheDeps = {}) =>
    runSharedCacheCommand(line.split(' '), { ...deps, ...changes });
  const turnOn = () => run('on --token-stdin --expires 2027-03-01');
  const ranEverything = () =>
    calls.length === 1 &&
    calls[0]?.command === 'bun' &&
    calls[0].args.join(' ') === 'type-check';

  it('is off by default and then runs everything', async () => {
    await run('status');
    expect(output).toMatch(/Shared cache: off\nNot used: it was not turned on/);
    output = '';
    expect(await run('type-check')).toBe(0);
    expect(output).toMatch(/Checking everything: the shared cache is off/);
    expect(ranEverything()).toBe(true);
  });

  it('turns on with one command and off with one', async () => {
    await turnOn();
    await run('status');
    expect(output).toMatch(/Shared cache: on\nToken ends: 2027-03-01/);
    expect(output).toMatch(/Used by: ttr cache type-check/);
    await run('off');
    output = '';
    await run('status --json');
    expect(JSON.parse(output)).toMatchObject({ on: false, usable: false });
    expect(output).not.toContain(token.id);
  });

  it('names the run that stopped all reuse', async () => {
    await turnOn();
    const fetchStop = async () => ({ state: 'stopped', run: RUN }) as const;
    const refused = async () => {
      throw new CacheUnusableError('main has stopped all reuse');
    };
    for (const changes of [{}, { fetchResults: refused }]) {
      output = '';
      await run('status', { ...changes, fetchStop });
      expect(output).toContain(
        `Not used: main has stopped all reuse, see run ${RUN}.`
      );
      expect(output).not.toContain('Used by');
    }
    output = '';
    await run('status --json', { fetchStop });
    expect(JSON.parse(output)).toMatchObject({
      stoppedByRun: RUN,
      usable: false,
    });
    output = '';
    await run('status', {
      fetchStop: async () => ({ state: 'unknown', reason: 'no answer' }),
    });
    expect(output).toMatch(/Not used: main's stop could not be checked: no/);
  });

  it('keeps the token in a file only its owner can read on Linux', async () => {
    await turnOn();
    const folder = join(home, '.tuturuuu/credentials/prod/turbo-cache');
    expect(statSync(folder).mode & 0o777).toBe(0o700);
    expect(statSync(join(folder, 'default.json')).mode & 0o777).toBe(0o600);
  });

  it('accepts only the Keychain on a Mac', async () => {
    const set = vi.fn(async () => ({}) as never);
    await run('on --token-stdin --expires 2027-03-01', {
      platform: 'darwin',
      store: { set, get: vi.fn(), delete: vi.fn() },
    });
    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({ backend: 'keychain' })
    );
  });

  it('refuses a missing, past or long end date and a malformed token', async () => {
    for (const line of [
      'on --token-stdin',
      'on --token-stdin --expires 2026-12-30',
      'on --token-stdin --expires 2027-04-15',
      'on --token-stdin --expires soon',
      'on --expires 2027-03-01',
    ])
      await expect(run(line)).rejects.toThrow();
    const error = await run('on --token-stdin --expires 2027-03-01', {
      readStdin: async () => token.secret,
    }).catch((caught: unknown) => caught);
    expect(String(error)).toMatch(/client ID/);
    expect(String(error)).not.toContain(token.secret);
    const pasted = await run(`on ${token.secret}`).catch(
      (caught: unknown) => caught
    );
    expect(String(pasted)).not.toContain(token.secret);
  });

  it('never prints the token or passes it to the check', async () => {
    await turnOn();
    await run('status');
    await run('type-check');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.command).toBe('node');
    expect(JSON.parse(calls[0]?.input ?? '')).toEqual({
      commit: content.commit,
      results: { 'apps/app': machine },
      run: RUN,
    });
    const seen = JSON.stringify(calls) + output;
    for (const part of [token.id, token.secret])
      expect(seen).not.toContain(part);
  });

  it('does not take a token from the environment', async () => {
    const env = {
      TTR_TURBO_CACHE_TOKEN: token.secret,
      TTR_CREDENTIAL_ENV: 'prod',
    };
    const store = createCredentialStore({
      homeDir: home,
      platform: 'linux',
      env,
    });
    expect(await store.get({ family: 'turbo-cache', env: 'prod' })).toBeNull();
  });

  it('runs everything when the results or the token cannot be used', async () => {
    await turnOn();
    for (const [changes, reason] of [
      [
        {
          fetchResults: async () => {
            throw new CacheUnusableError('the service is switched off');
          },
        },
        /the service is switched off/,
      ],
      [{ now: () => NOW + 90 * 24 * HOUR }, /the token has ended/],
      [{ platform: 'darwin' }, /only Linux machines/],
      [{ env: { CI: 'true' } }, /CI does not use this cache/],
      [{ cwd: home }, /no support/],
    ] as [SharedCacheDeps, RegExp][]) {
      output = '';
      calls = [];
      await run('type-check', changes);
      expect(output).toMatch(reason);
      expect(ranEverything()).toBe(true);
    }
  });

  it('returns the exit code of the check', async () => {
    await turnOn();
    expect(await run('type-check', { spawn: () => 2 })).toBe(2);
  });

  it('records a comparison only when asked', async () => {
    await turnOn();
    await run('type-check', { env: { TTR_CACHE_COMPARE_LOG: '/elsewhere' } });
    await run('type-check --compare');
    expect(calls[0]?.env).not.toHaveProperty('TTR_CACHE_COMPARE_LOG');
    expect(calls[1]?.env).toMatchObject({
      TTR_CACHE_COMPARE_LOG: join(
        home,
        '.tuturuuu/shared-cache-comparisons.jsonl'
      ),
    });
  });

  it('does not run on the M4 hub', async () => {
    await expect(
      run('type-check', { hostname: 'Mac-Mini-M4.local' })
    ).rejects.toThrow(/M4 hub/);
    expect(calls).toHaveLength(0);
  });
});
