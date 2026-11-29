import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { githubCache } from './ci-github-cache';
import { resourceTtl } from './gh-read-api';
import { runCachedGhRead } from './gh-read';

const run = {
  id: 42,
  status: 'completed',
  conclusion: 'success',
  name: 'CI',
  head_sha: 'a'.repeat(40),
};
const actions = 'repos/o/r/actions';
const pulls = 'repos/o/r/pulls';
const origin = 'https://api.github.com/';
const synthetic = 'dummy-token-for-ci-cache-test-only';
let dir: string;
let clock: number;
let requests: { url: string; init?: RequestInit }[];
let reply: (url: string, init?: RequestInit) => Response | Promise<Response>;

const json = (body: unknown, headers?: HeadersInit) =>
  Response.json(body, { headers });
const fetchImpl = (async (url: string, init?: RequestInit) => {
  requests.push({ url, init });
  return reply(url, init);
}) as typeof fetch;
const environment = () => ({
  GH_TOKEN: synthetic,
  GH_REPO: 'o/r',
  TTR_CI_CACHE_HOME: dir,
  PATH: process.env.PATH,
});
const options = () => ({
  realGh: '/unused/in-fixture',
  env: environment(),
  fetchImpl,
  now: () => clock,
});
async function gh(...args: string[]) {
  let stdout = '';
  let stderr = '';
  const code = await runCachedGhRead(args, {
    ...options(),
    stdoutBytes: (bytes) => {
      stdout += bytes.toString('utf8');
    },
    stdout: (text) => {
      stdout += text;
    },
    stderr: (text) => {
      stderr += text;
    },
  });
  return { code, stdout, stderr };
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ttr-gh-test-'));
  clock = Date.UTC(2026, 10, 29);
  requests = [];
  reply = () => {
    throw new Error('fixture request must provide a response');
  };
});
afterEach(async () => {
  await rm(dir, { force: true, recursive: true });
});

describe('cached gh routes', () => {
  it('routes watch by exact ID and keeps --exit-status opt-in', async () => {
    const wait = vi.fn(async () => 1);
    const runWatch = (...args: string[]) =>
      runCachedGhRead(['run', 'watch', ...args], {
        ...options(),
        wait,
        stderr: () => {},
      });
    expect(await runWatch('42', '-RO/R', '--interval=10')).toBe(0);
    expect(await runWatch('42', '--exit-status')).toBe(1);
    expect(wait.mock.calls).toEqual([
      [
        ['wait', 'o/r', '--run-id', '42', '--interval', '10s'],
        expect.objectContaining({ origin: origin.slice(0, -1) }),
      ],
      [['wait', 'o/r', '--run-id', '42'], expect.any(Object)],
    ]);
    expect((await gh('run', 'watch', '42', '--compact')).stderr).toMatch(
      /Remove --compact/u
    );
    expect(requests).toHaveLength(0);
  });

  it('serves list, view and REST API from shared canonical keys, including the SHA list used by ttr ci', async () => {
    reply = (url) =>
      json(
        url.includes('/runs?') ? { total_count: 1, workflow_runs: [run] } : run
      );
    const list = [
      'run',
      'list',
      '-L100',
      '--commit',
      run.head_sha,
      '--json',
      'databaseId,headSha,status',
    ];
    const view = ['run', 'view', '42', '--json', 'databaseId,conclusion'];
    expect(JSON.parse((await gh(...list)).stdout)).toEqual([
      { databaseId: 42, headSha: run.head_sha, status: 'completed' },
    ]);
    expect(
      (await gh('api', `${actions}/runs?per_page=100&head_sha=${run.head_sha}`))
        .code
    ).toBe(0);
    expect((await gh(...list)).code).toBe(0);
    expect(JSON.parse((await gh(...view)).stdout)).toEqual({
      databaseId: 42,
      conclusion: 'success',
    });
    expect(JSON.parse((await gh('api', `${actions}/runs/42`)).stdout)).toEqual(
      run
    );
    expect((await gh(...view, '-q', '.databaseId')).stdout).toBe('42\n');
    expect(requests).toHaveLength(2);
  });

  it('caches job lists, logs, and organization runners without forwarding auth to signed storage', async () => {
    const signed =
      'https://results.blob.core.windows.net/log.txt?sig=synthetic-signed-location';
    const jobs = `${actions}/runs/42/jobs`;
    const logs = `${actions}/jobs/7/logs`;
    const runners = 'orgs/o/actions/runners';
    const output = 'line with \x1b[31mcolor\x1b[0m\n';
    reply = (url, init) => {
      if (url === signed) {
        expect(new Headers(init?.headers).has('Authorization')).toBe(false);
        return new Response(output);
      }
      if (url.endsWith('/logs')) {
        if (new Headers(init?.headers).get('If-None-Match') === '"log"')
          return new Response(null, { status: 304 });
        return new Response(null, {
          status: 302,
          headers: { Location: signed, ETag: '"log"' },
        });
      }
      return json(
        url.endsWith('/jobs')
          ? { jobs: [{ id: 7, status: 'completed' }] }
          : { runners: [{ id: 1 }] }
      );
    };
    for (let i = 0; i < 2; i++) {
      expect(JSON.parse((await gh('api', jobs)).stdout)).toEqual({
        jobs: [{ id: 7, status: 'completed' }],
      });
      expect(JSON.parse((await gh('api', runners)).stdout)).toEqual({
        runners: [{ id: 1 }],
      });
    }
    expect((await gh('api', logs)).stdout).toBe('line with color\n');
    expect((await gh('api', '--allow-escape-sequences', logs)).stdout).toBe(
      output
    );
    expect(requests).toHaveLength(4);
    clock += 120_001;
    expect((await gh('api', logs)).stdout).toBe('line with color\n');
    expect(requests).toHaveLength(5);
    for (const file of await readdir(dir)) {
      expect(await readFile(join(dir, file), 'utf8')).not.toContain(
        'synthetic-signed-location'
      );
    }
    reply = () =>
      new Response(null, {
        status: 302,
        headers: { Location: 'https://outside.invalid/log' },
      });
    expect((await gh('api', `${actions}/jobs/8/logs`)).code).toBe(1);
    expect(requests).toHaveLength(6);
  });

  it('selects an enterprise host and keeps the enterprise bearer off GitHub.com', async () => {
    reply = () => json(run);
    const enterprise = {
      ...environment(),
      GH_REPO: 'github.company.test/O/R',
      GH_ENTERPRISE_TOKEN: 'dummy-enterprise-bearer',
    };
    const write = vi.fn();
    expect(
      await runCachedGhRead(['api', 'repos/{owner}/{repo}/actions/runs/42'], {
        ...options(),
        env: enterprise,
        stdout: write,
      })
    ).toBe(0);
    expect(requests[0]?.url).toBe(
      'https://github.company.test/api/v3/repos/o/r/actions/runs/42'
    );
    expect(new Headers(requests[0]?.init?.headers).get('Authorization')).toBe(
      'Bearer dummy-enterprise-bearer'
    );
  });

  it('coalesces peer invocations and refreshes an expired ETag free on 304', async () => {
    reply = (_url, init) =>
      new Headers(init?.headers).get('If-None-Match') === '"run-v1"'
        ? new Response(null, { status: 304 })
        : json(run, { ETag: '"run-v1"', 'X-RateLimit-Remaining': '4700' });
    const readers = await Promise.all([
      gh('api', `${actions}/runs/42`),
      gh('run', 'view', '42', '--json', 'databaseId'),
      gh('api', `${actions}/runs/42`),
    ]);
    expect(readers.map(({ code }) => code)).toEqual([0, 0, 0]);
    expect(requests).toHaveLength(1);
    clock += 120_001;
    expect((await gh('api', `${actions}/runs/42`)).code).toBe(0);
    expect(new Headers(requests[1]?.init?.headers).get('If-None-Match')).toBe(
      '"run-v1"'
    );
    expect((await githubCache(options()).readLedger()).remaining).toBe(4700);
    expect((await gh('api', `${actions}/runs/42`)).code).toBe(0);
    expect(requests).toHaveLength(2);
  });

  it('keeps REST stdout clean and waits for reset without using even an available ETag', async () => {
    const resetAt = clock + 900_000;
    reply = () =>
      json(run, {
        ETag: '"exists"',
        'X-RateLimit-Remaining': '299',
        'X-RateLimit-Reset': String(resetAt / 1000),
      });
    expect((await gh('api', `${actions}/runs/42`)).code).toBe(0);
    clock += 120_001;
    const stale = await gh('api', `${actions}/runs/42`);
    expect(JSON.parse(stale.stdout)).toEqual(run);
    expect(stale.stderr).toContain(
      `wait until ${new Date(resetAt).toISOString()}`
    );
    const miss = await gh('api', `${actions}/runs/43`);
    expect(miss).toMatchObject({
      code: 75,
      stdout: '',
      stderr: expect.stringContaining(new Date(resetAt).toISOString()),
    });
    expect(requests).toHaveLength(1);
  });

  it('paginates, slurps and refuses a cross-origin Link before sending auth', async () => {
    reply = (url) =>
      url.endsWith('?page=2')
        ? json([2])
        : json([1], { Link: `<${origin}${pulls}?page=2>; rel="next"` });
    expect(
      JSON.parse((await gh('api', '--paginate', '--slurp', pulls)).stdout)
    ).toEqual([[1], [2]]);
    reply = () =>
      json([1], {
        Link: '<https://outside.invalid/repos/o/r/pulls>; rel="next"',
      });
    expect((await gh('api', '--paginate', `${pulls}?extra=1`)).code).toBe(1);
    expect(requests.every(({ url }) => url.startsWith(origin))).toBe(true);
  });

  it('keeps credentials, query and arbitrary response content out of plaintext cache files', async () => {
    const value = 'sensitive-fixture-value';
    const endpoint = `${pulls}/7?another=${value}`;
    reply = () =>
      json(
        { body: value, authorization: synthetic },
        { ETag: `"${synthetic}"` }
      );
    expect(JSON.parse((await gh('api', endpoint)).stdout)).toEqual({
      body: value,
      authorization: synthetic,
    });
    for (const name of await readdir(dir)) {
      const file = join(dir, name);
      const body = await readFile(file, 'utf8');
      expect(name + body).not.toContain(synthetic);
      expect(name + body).not.toContain(value);
      expect(name + body).not.toContain('/pulls/7');
      expect((await stat(file)).mode & 0o777).toBe(0o600);
    }
    const changedAuth = {
      ...options(),
      env: { ...environment(), GH_TOKEN: 'different-dummy-credential' },
    };
    reply = () => new Response(null, { status: 404 });
    expect(
      await runCachedGhRead(['api', endpoint], {
        ...changedAuth,
        stdout: () => {},
        stderr: () => {},
      })
    ).toBe(1);
    expect(new Headers(requests[1]?.init?.headers).has('If-None-Match')).toBe(
      false
    );
  });

  it('uses a separate GraphQL budget for equivalent projections and keeps full REST responses', async () => {
    reply = (url, init) => {
      if (!url.endsWith('/graphql'))
        return json({ id: 10, state: 'closed', base: { ref: 'main' } });
      expect(init?.method).toBe('POST');
      const input = JSON.parse(String(init?.body));
      return input.variables.number
        ? json(
            {
              data: {
                repository: { pullRequest: { state: 'MERGED', number: 7 } },
              },
            },
            { 'X-RateLimit-Remaining': '1000' }
          )
        : json({
            data: {
              repository: { object: { oid: run.head_sha, status: null } },
            },
          });
    };
    const cache = githubCache(options());
    await mkdirForLedger(cache.dir);
    await cache.recordLedger({ remaining: 0, resetAt: clock + 600_000 });
    expect(await gh('api', `${pulls}/7`, '--jq', '.state')).toMatchObject({
      code: 0,
      stdout: 'closed\n',
    });
    expect(await gh('api', `${pulls}/7`, '-q.state')).toMatchObject({
      code: 0,
      stdout: 'closed\n',
    });
    expect(
      await gh(
        'api',
        `repos/o/r/commits/${run.head_sha}/status`,
        '--jq',
        '.state'
      )
    ).toMatchObject({ code: 0, stdout: 'pending\n' });
    expect(requests).toHaveLength(2);
    expect((await cache.readLedger()).remaining).toBe(0);
    expect((await gh('api', `${pulls}/7`)).code).toBe(75);
    clock += 600_001;
    expect(JSON.parse((await gh('api', `${pulls}/7`)).stdout)).toEqual({
      id: 10,
      state: 'closed',
      base: { ref: 'main' },
    });
  });

  it.each([
    ['run', 'rerun', '42'],
    ['run', 'cancel', '42'],
    ['workflow', 'run', 'CI'],
    ['api', `${actions}/runs/42/rerun`, '-XPOST'],
    ['api', '--method=PATCH', `${actions}/permissions`, '-f', 'enabled=true'],
    ['api', `${actions}/secrets/demo`, '--method', 'PUT', '--input', '-'],
    ['api', `${actions}/runs/42`, '--method=DELETE'],
    ['api', `${pulls}/7/comments`, '-fbody=hello'],
    ['api', 'repos/o/r/deployments', '-f', 'ref=main'],
  ])('passes the original write arguments through (%s %s)', async (...argv) => {
    expect((await gh(...argv)).code).toBeUndefined();
    expect(requests).toHaveLength(0);
  });

  it('rejects unsafe GET overrides and unsupported watch flags without delegation', async () => {
    expect(
      (await gh('api', `${actions}/runs/42`, '-H', 'Authorization: synthetic'))
        .code
    ).toBe(2);
    expect((await gh('api', `${actions}/%2e%2e/hooks`)).code).toBe(2);
    expect((await gh('run', 'watch', '42', '--unsupported')).code).toBe(2);
    expect(requests).toHaveLength(0);
  });
});

async function mkdirForLedger(path: string) {
  const { mkdir } = await import('node:fs/promises');
  await mkdir(path, { recursive: true });
}

describe('resource TTLs', () => {
  it.each([
    ['/repos/o/r/actions/runs', { workflow_runs: [run] }, 120_000],
    ['/repos/o/r/actions/runs/42', { status: 'in_progress' }, 20_000],
    [
      `/repos/o/r/commits/${run.head_sha}/check-runs`,
      { check_runs: [run] },
      300_000,
    ],
    [
      `/repos/o/r/commits/${run.head_sha}/check-runs`,
      { check_runs: [{ status: 'queued' }] },
      20_000,
    ],
    ['/repos/o/r/commits/main/check-runs', { check_runs: [run] }, 20_000],
    ['/repos/o/r/commits/main/statuses', [], 20_000],
    ['/repos/o/r/pulls/7', {}, 120_000],
  ])('classifies %s', (path, body, ttl) => {
    expect(resourceTtl(path)(body)).toBe(ttl);
  });
});
