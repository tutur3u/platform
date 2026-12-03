import assert from 'node:assert/strict';
import test from 'node:test';
import {
  executeGatedPublisher,
  gatedSatelliteUpload,
} from './satellite-upload-gate.mjs';

const account = 'a'.repeat(32);
const worker = 'tuturuuu-chat';
const path = `/accounts/${account}/workers/scripts/${worker}`;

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
          headers: { authorization: `Bearer ${token}` },
          body: 'synthetic',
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
          headers: { authorization: `Bearer ${token}` },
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
          headers: { authorization: `Bearer ${token}` },
          body: 'synthetic',
        });
        assert.equal(response.status, route === '/versions' ? 409 : 200);
      }
      for (const route of [
        `/accounts/${account}`,
        `/accounts/${account}/workers/scripts`,
        '/user/tokens/verify',
      ]) {
        const response = await fetch(base + route, {
          headers: { authorization: `Bearer ${token}` },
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
          headers: { authorization: `Bearer ${token}` },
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
          headers: { authorization: `Bearer ${proxyToken}` },
          body: 'fixture',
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
