import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { buildOutputTreeDigest } from './cf-build-output-tree.mjs';
import test from 'node:test';
import {
  executeGatedPublisher,
  expectedCfUserAgent,
  gatedSatelliteUpload,
  resolveSatelliteUpstreamUrl,
} from './satellite-upload-gate.mjs';

const cfUserAgent = expectedCfUserAgent();

const account = 'a'.repeat(32);
const worker = 'tuturuuu-chat';
const path = `/accounts/${account}/workers/scripts/${worker}`;
// cf's asset session request: a manifest of the files it may upload.
const assetHash = 'c'.repeat(32);
const sessionBody = JSON.stringify({
  manifest: { '/index.html': { hash: assetHash, size: 1 } },
});
const bodyFor = (route) =>
  route.endsWith('/assets-upload-session') ? sessionBody : 'synthetic';

test('rechecks admission after assets without forwarding a stopped version POST', async () => {
  const sequence = [];
  await gatedSatelliteUpload({
    account,
    worker,
    token: 'synthetic-write-token',
    revalidate: async () => {},
    verifyDeployment: async () => {},
    reserve: async (phase) => {
      sequence.push(phase);
      if (phase === 'upload') throw new Error('pin or lease changed');
    },
    cloudflare: async (url) => {
      sequence.push(url.pathname);
      return Response.json({
        success: true,
        result: { jwt: 'synthetic-asset-session' },
      });
    },
    execute: async (base, token) => {
      const post = (route) =>
        fetch(base + route, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${token}`,
            'user-agent': cfUserAgent,
          },
          body: bodyFor(route),
        });
      assert.equal((await post(path + '/assets-upload-session')).status, 200);
      assert.equal((await post(path + '/versions')).status, 409);
    },
  });
  assert.deepEqual(sequence, [
    'assets',
    '/client/v4' + path + '/assets-upload-session',
    'upload',
  ]);
});

test('persists the reservation before forwarding and refuses version replays and alternate writes', async () => {
  const sequence = [];
  await gatedSatelliteUpload({
    account,
    worker,
    token: 'synthetic-write-token',
    revalidate: async () => {},
    verifyDeployment: async () => {},
    reserve: async (phase) => sequence.push(phase),
    cloudflare: async (url, init) => {
      sequence.push(url.pathname);
      assert.equal(
        init.headers.get('authorization'),
        'Bearer synthetic-write-token'
      );
      return Response.json({ success: false }, { status: 503 });
    },
    execute: async (base, token) => {
      const request = (route, method = 'POST') =>
        fetch(base + route, {
          method,
          headers: {
            authorization: `Bearer ${token}`,
            'user-agent': cfUserAgent,
          },
          body: 'synthetic',
        });
      assert.equal((await request(path + '/versions')).status, 503);
      assert.equal((await request(path + '/versions')).status, 409);
      assert.equal((await request(path + '/secrets', 'PUT')).status, 409);
      assert.equal(
        (await request(path.replace('chat', 'pay') + '/versions')).status,
        409
      );
    },
  });
  assert.deepEqual(sequence, ['upload', '/client/v4' + path + '/versions']);
});

test('refuses a version POST when assignment changes after assets', async () => {
  let active = 'baseline';
  const forwarded = [];
  await gatedSatelliteUpload({
    account,
    worker,
    token: 'synthetic-write-token',
    reserve: async (operation) => {
      if (operation === 'upload') active = 'foreign';
    },
    revalidate: async () => {},
    verifyDeployment: async () => assert.equal(active, 'baseline'),
    cloudflare: async (url) => {
      forwarded.push(url.pathname);
      return Response.json({
        success: true,
        result: { jwt: 'synthetic-asset-session' },
      });
    },
    execute: async (base, token) => {
      for (const route of ['/assets-upload-session', '/versions']) {
        const response = await fetch(base + path + route, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${token}`,
            'user-agent': cfUserAgent,
          },
          body: bodyFor(route),
        });
        assert.equal(response.status, route === '/versions' ? 409 : 200);
      }
      for (const route of [
        `/accounts/${account}`,
        `/accounts/${account}/workers/scripts`,
        '/user/tokens/verify',
      ]) {
        const response = await fetch(base + route, {
          headers: {
            authorization: `Bearer ${token}`,
            'user-agent': cfUserAgent,
          },
        });
        assert.equal(response.status, 409);
      }
    },
  });
  assert.deepEqual(forwarded, ['/client/v4' + path + '/assets-upload-session']);
});

test('the actual subprocess receives only allowlisted environment variables', async () => {
  const parent = {
    PATH: process.env.PATH,
    TMPDIR: process.env.TMPDIR,
    GITHUB_TOKEN: 'synthetic-gh',
    GH_TOKEN: 'synthetic-gh',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'synthetic-oidc',
    ACTIONS_ID_TOKEN_REQUEST_URL: 'https://oidc.invalid',
    CLOUDFLARE_API_TOKEN: 'synthetic-provider',
    CLOUDFLARE_API_KEY: 'synthetic-key',
    NODE_OPTIONS: 'synthetic-option',
  };
  const result = JSON.parse(
    await executeGatedPublisher(
      process.execPath,
      ['-e', 'console.log(JSON.stringify(process.env))'],
      parent,
      { account, worker, token: parent.CLOUDFLARE_API_TOKEN }
    )
  );
  for (const key of [
    'GITHUB_TOKEN',
    'GH_TOKEN',
    'ACTIONS_ID_TOKEN_REQUEST_TOKEN',
    'ACTIONS_ID_TOKEN_REQUEST_URL',
    'CLOUDFLARE_API_KEY',
    'NODE_OPTIONS',
  ]) {
    assert.equal(result[key], undefined, key);
  }
  assert.equal(result.CLOUDFLARE_ACCOUNT_ID, account);
  assert.match(result.CLOUDFLARE_API_BASE_URL, /^http:\/\/127\.0\.0\.1:/u);
  assert.notEqual(result.CLOUDFLARE_API_TOKEN, parent.CLOUDFLARE_API_TOKEN);
});

test('pinned cf reads deployments and versions without account-wide discovery', async () => {
  const { cfCommand } = await import('./void-cf-publisher.mjs');
  const [command, prefix] = cfCommand({});
  const version = '20000000-0000-4000-8000-000000000000';
  const reads = [];
  const gate = {
    account,
    worker,
    token: 'synthetic-write-token',
    cloudflare: async (url, { method }) => {
      assert.equal(method, 'GET');
      reads.push(url.pathname);
      const result = url.pathname.endsWith('/deployments')
        ? { deployments: [] }
        : { id: version, bindings: [] };
      return Response.json({ success: true, result });
    },
  };
  await executeGatedPublisher(
    command,
    [...prefix, 'workers', 'deployments', 'list', '--worker', worker],
    process.env,
    gate
  );
  await executeGatedPublisher(
    command,
    [...prefix, 'workers', 'versions', 'get', version, '--worker-id', worker],
    process.env,
    gate
  );
  assert.deepEqual(reads, [
    '/client/v4' + path + '/deployments',
    '/client/v4' +
      path.replace('/workers/scripts/', '/workers/workers/') +
      '/versions/' +
      version,
  ]);
});

for (const change of [
  'operator stop',
  'lease expiry',
  'production ref advance',
]) {
  test(`buffered version POST stops after provider read observes ${change}`, async () => {
    let invalidated = false;
    let forwarded = 0;
    await gatedSatelliteUpload({
      account,
      worker,
      token: 'synthetic-write-token',
      reserve: async () => assert.equal(invalidated, false),
      verifyDeployment: async () => {
        invalidated = true;
      },
      revalidate: async () => {
        if (invalidated) throw new Error(change);
      },
      cloudflare: async () => {
        forwarded += 1;
        return Response.json({ success: true });
      },
      execute: async (base, token) => {
        const response = await fetch(base + path + '/versions', {
          method: 'POST',
          headers: {
            authorization: `Bearer ${token}`,
            'user-agent': cfUserAgent,
          },
          body: 'synthetic candidate',
        });
        assert.equal(response.status, 409);
      },
    });
    assert.equal(forwarded, 0);
  });
}

test('Serving Worker assets can upload but version creation rechecks changed main', async () => {
  const servingWorker = 'tuturuuu-learn';
  const servingPath = `/accounts/${account}/workers/scripts/${servingWorker}`;
  const providerRequests = [];
  let mainAdvanced = false;
  await gatedSatelliteUpload({
    account,
    worker: servingWorker,
    token: 'synthetic-write-token',
    reserve: async () => {},
    verifyDeployment: async () => {},
    revalidate: async () => {
      if (mainAdvanced) throw new Error('Main advanced');
    },
    cloudflare: async (url) => {
      providerRequests.push(url.pathname);
      return Response.json({
        success: true,
        result: { jwt: 'fixture-session' },
      });
    },
    execute: async (base, proxyToken) => {
      const post = (suffix) =>
        fetch(base + servingPath + suffix, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${proxyToken}`,
            'user-agent': cfUserAgent,
          },
          body: bodyFor(suffix),
        });
      assert.equal((await post('/assets-upload-session')).status, 200);
      mainAdvanced = true;
      assert.equal((await post('/versions')).status, 409);
    },
  });
  assert.deepEqual(providerRequests, [
    `/client/v4${servingPath}/assets-upload-session`,
  ]);
});

for (const advance of [false, true]) {
  test(`pinned cf publish ${advance ? 'refuses advanced main at POST' : 'creates a version on pinned main'}`, async (t) => {
    const build = mkdtempSync(join(tmpdir(), 'pinned-cf-upload-'));
    t.after(() => rmSync(build, { recursive: true, force: true }));
    const output = join(build, '.cloudflare/output/v1');
    const dir = join(output, 'workers/default');
    mkdirSync(join(dir, 'bundle'), { recursive: true });
    writeFileSync(join(dir, 'bundle/index.js'), 'export default {};');
    writeFileSync(
      join(output, 'config.json'),
      JSON.stringify({
        buildContext: { mode: 'production', isPreview: false },
      })
    );
    const servingWorker = 'tuturuuu-learn';
    writeFileSync(
      join(dir, 'worker.config.json'),
      JSON.stringify({
        name: servingWorker,
        compatibilityDate: '2026-01-01',
        env: {},
        manifest: {
          type: 'complete',
          mainModule: 'index.js',
          modules: { 'index.js': { type: 'esm' } },
        },
      })
    );
    writeFileSync(
      join(build, 'void-cf-receipt.json'),
      JSON.stringify({
        worker: servingWorker,
        treeSha256: buildOutputTreeDigest(build),
      })
    );
    const baseline = '10000000-0000-4000-8000-000000000000';
    const uploaded = '20000000-0000-4000-8000-000000000000';
    let mainAdvanced = false;
    let serviceReads = 0;
    let admittedPosts = 0;
    let forwardedPosts = 0;
    let versionListReads = 0;
    const run = () =>
      executeGatedPublisher(
        process.execPath,
        [
          'scripts/ci/void-cf-publisher.mjs',
          'publish',
          '--build',
          build,
          '--worker',
          servingWorker,
          '--message',
          'fixture',
        ],
        process.env,
        {
          account,
          worker: servingWorker,
          token: 'synthetic-write-token',
          reserve: async (phase) => {
            assert.equal(phase, 'upload');
            admittedPosts += 1;
          },
          verifyDeployment: async () => {},
          revalidate: async () => {
            assert.equal(mainAdvanced, false, 'Main advanced');
          },
          cloudflare: async (url, { method }) => {
            let result;
            if (url.pathname.endsWith('/deployments')) {
              result = {
                deployments: [
                  { versions: [{ version_id: baseline, percentage: 100 }] },
                ],
              };
            } else if (url.pathname.endsWith(`/services/${servingWorker}`)) {
              assert.equal(method, 'GET');
              serviceReads += 1;
              mainAdvanced = advance;
              result = {
                id: servingWorker,
                default_environment: {
                  environment: 'production',
                  script: { id: servingWorker },
                },
              };
            } else if (
              method === 'POST' &&
              url.pathname.endsWith('/versions')
            ) {
              forwardedPosts += 1;
              result = { id: uploaded, metadata: { has_preview: false } };
            } else if (url.pathname.endsWith('/versions')) {
              assert.equal(method, 'GET');
              versionListReads += 1;
              result = [{ id: uploaded }];
            } else {
              result = {
                id: url.pathname.split('/').at(-1),
                bindings: [],
                compatibility_date: '2026-01-01',
                main_module: 'index.js',
              };
            }
            return Response.json({ success: true, result });
          },
        }
      );
    if (advance) await assert.rejects(run, /refused the request/u);
    else assert.equal(JSON.parse(await run()).versionId, uploaded);
    assert.equal(serviceReads, 1);
    assert.equal(admittedPosts, 1);
    assert.equal(forwardedPosts, advance ? 0 : 1);
    assert.equal(versionListReads, advance ? 0 : 1);
  });
}

test(
  'a stopped gated publisher takes every cf process it started down with it',
  {
    timeout: 20_000,
  },
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'satellite-gate-group-'));
    const pidFile = join(dir, 'cf.pid');
    const capFile = join(dir, 'cap');
    const stub = join(dir, 'publisher.mjs');
    // A publisher that starts a "cf" child that would outlive it.
    writeFileSync(
      stub,
      `import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
writeFileSync(${JSON.stringify(capFile)}, String(process.env.VOID_CF_CALL_TIMEOUT_MS));
const cf = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
writeFileSync(${JSON.stringify(pidFile)}, String(cf.pid));
setInterval(() => {}, 1000);
`
    );
    const alive = (pid) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    let cfPid;
    try {
      await assert.rejects(
        executeGatedPublisher(
          process.execPath,
          [stub, 'publish'],
          process.env,
          { account, worker, token: 'synthetic-write-token' },
          { timeout: 1_500 }
        ),
        /timed out after 1500 ms; the group was killed/
      );
      assert.ok(existsSync(pidFile), 'the cf child started');
      cfPid = Number(readFileSync(pidFile, 'utf8'));
      assert.equal(alive(cfPid), false, 'the cf child died with its group');
      const cap = Number(readFileSync(capFile, 'utf8'));
      assert.ok(cap > 0 && cap < 1_500, `per-call cap ${cap} is below 1500`);
    } finally {
      // A failed assertion above must not leave the stub's cf child running.
      if (!cfPid && existsSync(pidFile))
        cfPid = Number(readFileSync(pidFile, 'utf8'));
      if (cfPid && alive(cfPid)) process.kill(cfPid, 'SIGKILL');
      rmSync(dir, { recursive: true, force: true });
    }
  }
);

test('the GA versions list alias preserves the authorized Worker and query scope', () => {
  const alias =
    '/client/v4' +
    path.replace('/workers/scripts/', '/workers/workers/') +
    '/versions';
  const exact = resolveSatelliteUpstreamUrl(`${alias}?per_page=20`, 'GET', {
    account,
    worker,
  });
  assert.equal(exact?.url.pathname, '/client/v4' + path + '/versions');
  assert.equal(exact?.url.search, '?per_page=20');
  assert.equal(
    resolveSatelliteUpstreamUrl(alias, 'POST', { account, worker }),
    null
  );
  assert.equal(
    resolveSatelliteUpstreamUrl(alias.replace(worker, 'foreign'), 'GET', {
      account,
      worker,
    }),
    null
  );
});

test('the Worker object read resolves only as a GET on the authorized Worker', () => {
  const object =
    '/client/v4' + path.replace('/workers/scripts/', '/workers/workers/');
  const exact = resolveSatelliteUpstreamUrl(object, 'GET', { account, worker });
  assert.equal(exact?.kind, 'read');
  assert.equal(exact?.url.href, `https://api.cloudflare.com${object}`);
  for (const [method, target] of [
    ['POST', object],
    ['PATCH', object],
    ['PUT', object],
    ['DELETE', object],
    ['GET', `${object}?evil=1`],
    ['GET', `${object}/`],
    ['GET', `${object}/previews`],
    ['GET', object.replace(worker, 'foreign')],
    ['GET', object.replace(worker, `${worker}-x`)],
  ]) {
    assert.equal(
      resolveSatelliteUpstreamUrl(target, method, { account, worker }),
      null,
      `${method} ${target}`
    );
  }
});

test('forwards the preview subdomain read cf makes after a has_preview version POST', async () => {
  // cf workers versions create reads GET /workers/workers/{worker} after the
  // version POST whenever the provider reports metadata.has_preview.
  const version = '30000000-0000-4000-8000-000000000000';
  const forwarded = [];
  const statuses = await gatedSatelliteUpload({
    account,
    worker,
    token: 'synthetic-write-token',
    reserve: async () => {},
    verifyDeployment: async () => {},
    revalidate: async () => {},
    cloudflare: async (url, { method }) => {
      forwarded.push(`${method} ${url.pathname}`);
      return Response.json({
        success: true,
        result: url.pathname.endsWith('/versions')
          ? { id: version, metadata: { has_preview: true } }
          : { subdomain: { enabled: false, previews_enabled: true } },
      });
    },
    execute: async (base, token) => {
      const call = (route, method, body) =>
        fetch(base + route, {
          method,
          headers: {
            authorization: `Bearer ${token}`,
            'user-agent': cfUserAgent,
          },
          body,
        }).then((response) => response.status);
      return [
        await call(`${path}/versions?bindings_inherit=strict`, 'POST', 'x'),
        await call(
          path.replace('/workers/scripts/', '/workers/workers/'),
          'GET'
        ),
      ];
    },
  });
  assert.deepEqual(statuses, [200, 200]);
  assert.deepEqual(forwarded, [
    `POST /client/v4${path}/versions`,
    `GET /client/v4${path.replace('/workers/scripts/', '/workers/workers/')}`,
  ]);
});

test('the expected User-Agent is the installed pinned cf version', () => {
  assert.match(cfUserAgent, /^cf-cli\/\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$/u);
  const dir = mkdtempSync(join(tmpdir(), 'cf-ua-'));
  try {
    const file = join(dir, 'package.json');
    writeFileSync(file, JSON.stringify({ name: 'cf', version: '9.8.7' }));
    assert.equal(
      expectedCfUserAgent(() => file),
      'cf-cli/9.8.7'
    );
    writeFileSync(file, JSON.stringify({ name: 'wrangler', version: '4.0.0' }));
    assert.throws(() => expectedCfUserAgent(() => file), /Pinned cf package/u);
    writeFileSync(file, JSON.stringify({ name: 'cf', version: '' }));
    assert.throws(() => expectedCfUserAgent(() => file), /no version/u);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('refuses any client that is not the pinned cf before a fence or provider call', async () => {
  const [, major, rest] = /^cf-cli\/(\d+)(.*)$/u.exec(cfUserAgent);
  const sequence = [];
  const statuses = await gatedSatelliteUpload({
    account,
    worker,
    token: 'synthetic-write-token',
    reserve: async (phase) => sequence.push(phase),
    verifyDeployment: async () => sequence.push('verify'),
    revalidate: async () => sequence.push('revalidate'),
    cloudflare: async (url) => {
      sequence.push(url.pathname);
      return Response.json({ success: true, result: {} });
    },
    execute: async (base, token) => {
      const statuses = [];
      for (const userAgent of [
        undefined,
        'node',
        'undici',
        `cf-cli/${Number(major) + 1}${rest}`,
        `${cfUserAgent}.1`,
        cfUserAgent.toUpperCase(),
        `wrangler/4.0.0 ${cfUserAgent}`,
      ]) {
        for (const [route, method] of [
          [path, 'GET'],
          [path + '/assets-upload-session', 'POST'],
          [path + '/versions', 'POST'],
        ]) {
          const headers = { authorization: `Bearer ${token}` };
          // fetch sends "node" unless told otherwise; '' sends an empty UA.
          headers['user-agent'] = userAgent ?? '';
          const response = await fetch(base + route, {
            method,
            headers,
            body: method === 'POST' ? 'synthetic' : undefined,
          });
          statuses.push(response.status);
        }
      }
      return statuses;
    },
  });
  assert.deepEqual(statuses, Array(21).fill(409));
  assert.deepEqual(sequence, []);
});

test('forwards the pinned cf User-Agent on every provider request and never the client token', async () => {
  const seen = [];
  await gatedSatelliteUpload({
    account,
    worker,
    token: 'synthetic-write-token',
    reserve: async () => {},
    verifyDeployment: async () => {},
    revalidate: async () => {},
    cloudflare: async (url, { method, headers }) => {
      seen.push([
        `${method} ${url.pathname}`,
        headers.get('user-agent'),
        headers.get('authorization'),
      ]);
      return Response.json({
        success: true,
        result: url.pathname.endsWith('/assets-upload-session')
          ? { jwt: 'synthetic-asset-session', buckets: [[assetHash]] }
          : { id: '30000000-0000-4000-8000-000000000000' },
      });
    },
    execute: async (base, token) => {
      const call = (route, method, authorization = `Bearer ${token}`) =>
        fetch(base + route, {
          method,
          headers: { authorization, 'user-agent': cfUserAgent },
          body: method === 'POST' ? bodyFor(route) : undefined,
        }).then((response) => assert.equal(response.status, 200));
      await call(path + '/deployments', 'GET');
      await call(path + '/assets-upload-session', 'POST');
      await call(
        `/accounts/${account}/workers/assets/upload?base64=true`,
        'POST',
        'Bearer synthetic-asset-session'
      );
      await call(path + '/versions', 'POST');
    },
  });
  assert.deepEqual(
    seen.map(([route]) => route.replace(`/accounts/${account}`, '')),
    [
      `GET /client/v4/workers/scripts/${worker}/deployments`,
      `POST /client/v4/workers/scripts/${worker}/assets-upload-session`,
      'POST /client/v4/workers/assets/upload',
      `POST /client/v4/workers/scripts/${worker}/versions`,
    ]
  );
  for (const [, userAgent] of seen) assert.equal(userAgent, cfUserAgent);
  assert.deepEqual(
    seen.map(([, , authorization]) => authorization),
    [
      'Bearer synthetic-write-token',
      'Bearer synthetic-write-token',
      'Bearer synthetic-asset-session',
      'Bearer synthetic-write-token',
    ]
  );
});

test('resolveSatelliteUpstreamUrl reconstructs allowlisted Cloudflare URLs and rejects SSRF and query smuggling', async () => {
  const versionId = '20000000-0000-4000-8000-000000000000';
  const bucket = 'b'.repeat(32);
  const ok = resolveSatelliteUpstreamUrl(
    `/client/v4${path}/versions?bindings_inherit=strict`,
    'POST',
    { account, worker }
  );
  assert.equal(ok?.kind, 'versionPost');
  assert.equal(
    ok?.url.href,
    `https://api.cloudflare.com/client/v4${path}/versions?bindings_inherit=strict`
  );
  assert.equal(
    resolveSatelliteUpstreamUrl(
      `/client/v4/accounts/${account}/workers/assets/upload/${bucket}?base64=true`,
      'POST',
      { account, worker }
    )?.kind,
    'assetPost'
  );
  assert.equal(
    resolveSatelliteUpstreamUrl(
      `/client/v4${path}/versions/${versionId}?page=1&per_page=50`,
      'GET',
      { account, worker }
    )?.kind,
    'read'
  );

  for (const [method, badTarget] of [
    ['GET', `//evil.test/client/v4${path}/deployments`],
    ['GET', `https://evil.test/client/v4${path}/deployments`],
    ['GET', `/client/v4${path}/deployments?evil=1`],
    ['GET', `/client/v4${path}/deployments?page=0`],
    ['GET', `/client/v4${path}/deployments?page=10000`],
    ['GET', `/client/v4${path}/deployments?deployable=maybe`],
    ['GET', `/client/v4${path}/deployments?page=1&`],
    ['GET', `/client/v4${path}/deployments?=1`],
    ['POST', `/client/v4${path}/versions?bindings_inherit=loose`],
    ['POST', `/client/v4${path}/versions?bindings_inherit=strict&extra=1`],
    [
      'POST',
      `/client/v4${path}/versions?bindings_inherit=strict&bindings_inherit=strict`,
    ],
    ['POST', `/client/v4${path}/assets-upload-session?base64=true`],
    [
      'POST',
      `/client/v4/accounts/${account}/workers/assets/upload/${'a'.repeat(31)}?base64=true`,
    ],
    [
      'POST',
      `/client/v4/accounts/${account}/workers/assets/upload/${'a'.repeat(65)}?base64=true`,
    ],
    [
      'POST',
      `/client/v4/accounts/${account}/workers/assets/upload/NOTHEX00000000000000000000000000?base64=true`,
    ],
    ['GET', `/client/v4${path}/versions/not-a-uuid`],
    ['GET', `/client/v4${path}/deployments#fragment`],
    ['GET', `/client/v4${path}/deployments@evil.test`],
    ['GET', `/client/v4${path}/./deployments`],
    ['GET', `/client/v4${path}/../other/deployments`],
    ['GET', `/client/v4${path}/%2e%2e/other/deployments`],
    ['GET', `/client/v4${path}\\deployments`],
    ['GET', `/client/v4${path}/deployments\x1f`],
    ['GET', `/client/v4${path}/deployments\x7f`],
    ['GET', `/client/v4${path}/deployments\r\nX-Injected: 1`],
    ['PUT', `/client/v4${path}/versions`],
    ['DELETE', `/client/v4${path}/versions`],
  ]) {
    assert.equal(
      resolveSatelliteUpstreamUrl(badTarget, method, { account, worker }),
      null,
      `${method} ${badTarget}`
    );
  }

  // Every allowlisted route resolves to https://api.cloudflare.com and rejects
  // invalid account/worker bindings or injected control/authority characters.
  const validCases = [
    ['GET', `/client/v4${path}`, 'read'],
    [
      'GET',
      `/client/v4/accounts/${account}/workers/services/${worker}`,
      'read',
    ],
    ['GET', `/client/v4${path}/versions`, 'read'],
    [
      'GET',
      `/client/v4${path}/deployments?page=2&per_page=20&deployable=true`,
      'read',
    ],
    ['GET', `/client/v4${path}/settings`, 'read'],
    ['GET', `/client/v4${path}/script-settings`, 'read'],
    ['GET', `/client/v4${path}/secrets`, 'read'],
    ['GET', `/client/v4${path}/versions/${versionId}?deployable=false`, 'read'],
    [
      'GET',
      `/client/v4/accounts/${account}/workers/workers/${worker}/versions/${versionId}`,
      'read',
    ],
    ['GET', `/client/v4/accounts/${account}/workers/workers/${worker}`, 'read'],
    [
      'POST',
      `/client/v4${path}/versions?bindings_inherit=strict`,
      'versionPost',
    ],
    ['POST', `/client/v4${path}/assets-upload-session`, 'assetSession'],
    [
      'POST',
      `/client/v4/accounts/${account}/workers/assets/upload?base64=true`,
      'assetPost',
    ],
    [
      'POST',
      `/client/v4/accounts/${account}/workers/assets/upload/${bucket}?base64=true`,
      'assetPost',
    ],
  ];
  for (const [method, target, expectedKind] of validCases) {
    const resolved = resolveSatelliteUpstreamUrl(target, method, {
      account,
      worker,
    });
    assert.equal(resolved?.kind, expectedKind, `${method} ${target}`);
    assert.equal(resolved?.url.origin, 'https://api.cloudflare.com');
    assert.equal(
      resolveSatelliteUpstreamUrl(target, method, {
        account: 'not-32-hex',
        worker,
      }),
      null
    );
    assert.equal(
      resolveSatelliteUpstreamUrl(target, method, {
        account,
        worker: 'unregistered-worker',
      }),
      null
    );
    for (const inject of ['#x', '@evil.test', '\\x', '%2f', '\x00', '\r\n']) {
      assert.equal(
        resolveSatelliteUpstreamUrl(`${target}${inject}`, method, {
          account,
          worker,
        }),
        null,
        `injected ${JSON.stringify(inject)} into ${target}`
      );
    }
  }

  let forwarded = 0;
  await gatedSatelliteUpload({
    account,
    worker,
    token: 'synthetic-write-token',
    reserve: async () => {},
    verifyDeployment: async () => {},
    revalidate: async () => {},
    cloudflare: async () => {
      forwarded += 1;
      return Response.json({ success: true });
    },
    execute: async (base, proxyToken) => {
      const smuggled = await fetch(`${base}${path}/deployments?evil=1`, {
        headers: {
          authorization: `Bearer ${proxyToken}`,
          'user-agent': cfUserAgent,
        },
      });
      assert.equal(smuggled.status, 409);
    },
  });
  assert.equal(forwarded, 0);
});
