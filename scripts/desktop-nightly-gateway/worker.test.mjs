import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import test from 'node:test';
import { githubIdentity } from './github-identity.mjs';
import { gateway } from './worker.mjs';

const now = Date.parse('2027-01-02T01:00:00.000Z');
const sha = 'a'.repeat(40);
const version = '1.1.27010201';
const identity = {
  run: '20',
  workflowCommit: sha,
  repositoryId: '10',
  expires: now + 1000,
};
const body = 'bytes';
const file = {
  size: body.length,
  sha256: createHash('sha256').update(body).digest('hex'),
};
const zip = `fixed/${version}/Tuturuuu-Nightly-macos-arm64.zip`;
const current = 'current/publication.json';
const record = {
  enabled: true,
  stop: false,
  decisionId: 'nightly-publish-01',
  action: 'publish',
  version,
  repositoryId: '10',
  run: '20',
  workflowCommit: sha,
  source: sha,
  validFrom: now - 1000,
  until: now + 1000,
  previousETag: null,
  files: { zip: file, snapshot: file, receipt: file },
};

function fixture({ authorize = async () => record, clock = () => now } = {}) {
  const calls = [];
  const logs = [];
  const objects = new Map();
  const worker = gateway({
    now: clock,
    repositoryId: '10',
    identify: async () => identity,
    authority: authorize,
    log: (entry) => logs.push(JSON.parse(entry)),
    bucket: {
      async get(key) {
        calls.push(['get', key]);
        return objects.get(key) ?? null;
      },
      async put(key, stream, options) {
        calls.push(['put', key]);
        const bytes = Buffer.from(await new Response(stream).arrayBuffer());
        assert.equal(
          options.sha256,
          createHash('sha256').update(bytes).digest('hex')
        );
        if (objects.has(key) && options.onlyIf.get('If-None-Match') === '*')
          return null;
        const stored = { body: bytes, httpEtag: '"' + 'a'.repeat(32) + '"' };
        objects.set(key, stored);
        return stored;
      },
    },
  });
  const send = (key, method = 'PUT', overrides = {}) =>
    worker.fetch(
      new Request('https://gateway.example/' + key, {
        method,
        ...(method === 'PUT' && { body }),
        headers: Object.fromEntries(
          Object.entries({
            Authorization: 'Bearer synthetic',
            'X-Nightly-Version': version,
            'Content-Length': String(body.length),
            'Content-Type':
              key === current ? 'application/json' : 'application/zip',
            'If-None-Match': '*',
            ...overrides,
          }).filter(([, value]) => value !== null)
        ),
      })
    );
  return { send, calls, logs };
}

test('only exact keys and create-only writes are allowed', async () => {
  const { send, calls, logs } = fixture();
  for (const path of [
    'fixed/',
    'other',
    zip.replace('27010201', '27010202'),
    'current/latest.json',
    zip + '?list=1',
  ])
    assert.equal((await send(path)).status, 403);
  assert.equal((await send(zip, 'DELETE')).status, 405);
  assert.equal(calls.length, 0);
  assert.equal(
    (await send(zip, 'PUT', { 'If-Match': '"' + 'a'.repeat(32) + '"' })).status,
    412
  );
  assert.equal((await send(zip)).status, 200);
  assert.equal((await send(zip)).status, 412);
  assert.equal(await (await send(zip, 'GET')).text(), body);
  assert.ok(!JSON.stringify(logs).includes('synthetic'));
});

test('a changed stop after validation prevents even the conditional write', async () => {
  let reads = 0;
  const { send, calls } = fixture({
    authorize: async () => ({ ...record, stop: ++reads === 1 ? false : true }),
  });
  assert.equal(
    (
      await send(`publication-receipts/${version}.json`, 'PUT', {
        'Content-Type': 'application/json',
      })
    ).status,
    403
  );
  assert.equal(calls.length, 0);
});

test('bad file length is refused and a mismatched digest never produces a success', async () => {
  const { send } = fixture();
  assert.equal((await send(zip, 'PUT', { 'Content-Length': '1' })).status, 400);
  const corrupt = fixture({
    authorize: async () => ({
      ...record,
      files: { ...record.files, zip: { ...file, sha256: 'a'.repeat(64) } },
    }),
  });
  assert.equal((await corrupt.send(zip)).status, 503);
});

test('GitHub claims are accepted only after verifying a real signature', async () => {
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const key = {
    ...pair.publicKey.export({ format: 'jwk' }),
    kid: 'test-key',
    alg: 'RS256',
    use: 'sig',
  };
  const encode = (value) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const header = encode({ alg: 'RS256', kid: key.kid });
  const claims = {
    iss: 'https://token.actions.githubusercontent.com',
    aud: 'tuturuuu-desktop-nightly-publish',
    repository: 'tutur3u/platform',
    repository_id: '10',
    ref: 'refs/heads/main',
    ref_type: 'branch',
    environment: 'desktop-nightly-publish',
    sub: 'repo:tutur3u/platform:environment:desktop-nightly-publish',
    workflow_ref:
      'tutur3u/platform/.github/workflows/desktop-nightly-publish.yaml@refs/heads/main',
    job_workflow_ref:
      'tutur3u/platform/.github/workflows/desktop-nightly-publish.yaml@refs/heads/main',
    runner_environment: 'github-hosted',
    jti: 'test-id',
    workflow_sha: sha,
    sha,
    run_id: '20',
    run_attempt: '1',
    event_name: 'workflow_dispatch',
    iat: now / 1000 - 5,
    nbf: now / 1000 - 5,
    exp: now / 1000 + 60,
  };
  function bearer(overrides = {}, corrupt = false, algorithm = 'RS256') {
    const algorithmHeader =
      algorithm === 'RS256' ? header : encode({ alg: algorithm, kid: key.kid });
    const content = algorithmHeader + '.' + encode({ ...claims, ...overrides });
    const signature = sign('sha256', Buffer.from(content), pair.privateKey);
    if (corrupt) signature[0] ^= 1;
    return 'Bearer ' + content + '.' + signature.toString('base64url');
  }
  let downloads = 0;
  const verifier = {
    now: () => now,
    fetch: async (url) => {
      downloads++;
      assert.equal(
        url,
        'https://token.actions.githubusercontent.com/.well-known/jwks'
      );
      return Response.json({ keys: [key] });
    },
  };
  await assert.rejects(
    githubIdentity(bearer({ repository: 'other' }), verifier)
  );
  assert.equal(downloads, 0);
  assert.equal((await githubIdentity(bearer(), verifier)).run, '20');
  assert.equal((await githubIdentity(bearer(), verifier)).run, '20');
  assert.equal(downloads, 1);
  for (const claims of [
    { run_attempt: '2' },
    { event_name: 'pull_request' },
    { environment: 'other' },
    { workflow_ref: 'other' },
    { aud: 'other' },
    { iss: 'other' },
    { repository: 'other' },
    { ref: 'refs/heads/other' },
    { sub: 'other' },
    { runner_environment: 'self-hosted' },
    { job_workflow_ref: 'other' },
    { exp: now / 1000 },
    { jti: '' },
    { workflow_sha: 'b'.repeat(40) },
    { exp: now / 1000 + 601 },
  ])
    await assert.rejects(
      githubIdentity(bearer(claims), verifier),
      /Untrusted publication/u
    );
  await assert.rejects(
    githubIdentity(bearer({}, false, 'HS256'), verifier),
    /Invalid identity header/u
  );
  await assert.rejects(
    githubIdentity(bearer({}, true), verifier),
    /Invalid identity signature/u
  );
});

test('two real offerNightly calls and a stopped withdrawal use the gateway transaction', async () => {
  const { offerNightly, withdrawNightly } =
    await import('../lumen-packs/nightly-publication.mjs');
  const objects = new Map();
  let generation = 0;
  let scope;
  let stop = false;
  const keyNames = {
    zip: 'Tuturuuu-Nightly-macos-arm64.zip',
    dmg: 'Tuturuuu-Nightly-macos-arm64.dmg',
  };
  const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
  const worker = gateway({
    now: () => now,
    repositoryId: '10',
    identify: async () => identity,
    log: () => {},
    authority: async (context) => {
      assert.equal(context.path, scope.path);
      assert.equal(context.method, scope.method);
      if (context.sha256) assert.equal(context.sha256, hash(scope.bytes));
      return scope.decision;
    },
    bucket: {
      async get(key) {
        const object = objects.get(key);
        return object
          ? { ...object, text: async () => String(object.body) }
          : null;
      },
      async head(key) {
        return objects.get(key);
      },
      async put(key, input, options) {
        const prior = objects.get(key);
        if (
          options.onlyIf.get('If-None-Match') === '*'
            ? prior
            : prior?.httpEtag !== options.onlyIf.get('If-Match')
        )
          return null;
        const bytes = Buffer.from(await new Response(input).arrayBuffer());
        if (options.sha256) assert.equal(options.sha256, hash(bytes));
        const object = {
          body: bytes,
          size: bytes.length,
          customMetadata: options.customMetadata,
          httpEtag: '"' + String(++generation).padStart(32, '0') + '"',
        };
        objects.set(key, object);
        return object;
      },
    },
  });

  const candidate = (count) => {
    const build = '2701020' + count;
    const version = '1.1.' + build;
    const files = {};
    const items = Object.entries(keyNames).map(([kind, name]) => {
      const bytes = Buffer.from(kind + count);
      files[kind] = { name, size: bytes.length, sha256: hash(bytes) };
      const key = `fixed/${version}/${name}`;
      return { key, path: key, bytes };
    });
    const exact = {
      source: sha,
      build,
      version,
      zipSha256: files.zip.sha256,
      dmgSha256: files.dmg.sha256,
      cipherSha256: sha.padEnd(64, 'b'),
      engineSha256: sha.padEnd(64, 'c'),
    };
    const proofs = Object.fromEntries(
      ['signed', 'readBack', 'chat', 'installedUpdate'].map((stage, i) => [
        stage,
        {
          ...exact,
          stage,
          passed: true,
          run: 1,
          job: i + 1,
          started: new Date(now - 10_000 + i * 1000).toISOString(),
          finished: new Date(now - 9000 + i * 1000).toISOString(),
          cases: ['new', 'replaced'],
          download: true,
          fromVersion: '1.1.26123102',
          fromZipSha256: 'a'.repeat(64),
        },
      ])
    );
    const makeCall =
      (action = 'publish') =>
      async (method, path, headers, bytes) => {
        const operation =
          path === current
            ? 'snapshot'
            : path.startsWith('publication-receipts/')
              ? 'receipt'
              : path.endsWith('.zip')
                ? 'zip'
                : path.endsWith('.dmg')
                  ? 'dmg'
                  : null;
        scope = {
          method,
          path,
          bytes,
          decision: {
            ...record,
            action,
            version,
            stop,
            previousETag: headers?.['if-match'] ?? null,
            files: {
              ...files,
              ...(bytes && {
                [operation]: { size: bytes.length, sha256: hash(bytes) },
              }),
            },
          },
        };
        return worker.fetch(
          new Request('https://gateway.example/' + path, {
            method,
            body: bytes,
            headers: {
              ...headers,
              'X-Nightly-Version': version,
              'X-Nightly-Action': action,
              ...(bytes && { 'Content-Length': String(bytes.length) }),
            },
          })
        );
      };
    return {
      version,
      items,
      call: makeCall(),
      withdraw: makeCall('withdraw'),
      plan: {
        items,
        version,
        latest: JSON.stringify({
          app: 'com.tuturuuu.desktop.nightly',
          version,
          build: Number(build),
          commit: sha,
          files: { zip: files.zip, image: files.dmg },
        }),
        feed: JSON.stringify({
          currentRelease: version,
          releases: [{ updateTo: { sha256: files.zip.sha256 } }],
        }),
      },
      options: {
        candidate: exact,
        proofs,
        now: () => new Date(now - 123),
        authorize: async () => ({
          ...exact,
          action: 'publish',
          authorized: true,
        }),
      },
    };
  };

  for (const count of [1, 2]) {
    const sample = candidate(count);
    for (const { key, bytes } of sample.items) {
      const response = await sample.call(
        'PUT',
        key,
        {
          'content-type': key.endsWith('.zip')
            ? 'application/zip'
            : 'application/x-apple-diskimage',
          'if-none-match': '*',
        },
        bytes
      );
      assert.equal(response.status, 200);
    }
    if (count === 2) {
      const live = objects.get(current);
      const changed = async (method, path, headers, bytes) => {
        if (method === 'PUT' && path === current) {
          const proposed = JSON.parse(String(bytes));
          proposed.history.releases[1].source = 'e'.repeat(40);
          bytes = Buffer.from(JSON.stringify(proposed));
        }
        return sample.call(method, path, headers, bytes);
      };
      await assert.rejects(
        offerNightly(sample.plan, changed, sample.options),
        /409/u
      );
      assert.equal(objects.get(current), live);
      const key = sample.items[0].key;
      const stored = objects.get(key);
      objects.set(key, {
        ...stored,
        customMetadata: { sha256: 'a'.repeat(64) },
      });
      await assert.rejects(
        offerNightly(sample.plan, sample.call, sample.options),
        /409/u
      );
      objects.set(key, stored);
    }
    const offered = await offerNightly(
      sample.plan,
      sample.call,
      sample.options
    );
    assert.equal(offered.published, new Date(now).toISOString());
    if (count === 2) {
      stop = true;
      const hostileWithdraw = (method, path, headers, bytes) => {
        if (method === 'PUT') {
          const proposed = JSON.parse(String(bytes));
          proposed.history.releases[1].source = 'e'.repeat(40);
          bytes = Buffer.from(JSON.stringify(proposed));
        }
        return sample.withdraw(method, path, headers, bytes);
      };
      await assert.rejects(
        withdrawNightly(sample.version, hostileWithdraw),
        /403/u
      );
      await assert.rejects(
        withdrawNightly(sample.version, sample.call),
        /403/u
      );
      assert.equal(
        await withdrawNightly(sample.version, sample.withdraw),
        true
      );
      assert.equal(JSON.parse(String(objects.get(current).body)).latest, null);
      const future = candidate(3);
      assert.equal(
        await withdrawNightly(future.version, future.withdraw),
        true
      );
      stop = false;
      await assert.rejects(
        offerNightly(future.plan, future.call, future.options),
        /was withdrawn/u
      );
    }
  }
});

test('the authority record must bind every identity, decision and expiry field', async () => {
  for (const change of [
    { enabled: false },
    { stop: true },
    { action: 'withdraw' },
    { repositoryId: '11' },
    { run: '21' },
    { workflowCommit: 'f'.repeat(40) },
    { version: '1.1.27010202' },
    { source: 'invalid' },
    { validFrom: now + 1 },
    { until: now },
    { validFrom: now - 86_400_000 },
    { decisionId: '' },
  ]) {
    const { send, calls } = fixture({
      authorize: async () => ({ ...record, ...change }),
    });
    assert.equal((await send(zip)).status, 403, JSON.stringify(change));
    assert.equal(calls.length, 0);
  }
});

test('approved absent, refused and failed reads have distinct statuses', async () => {
  const allowed = fixture();
  assert.equal((await allowed.send(zip, 'GET')).status, 404);
  assert.equal((await allowed.send('other', 'GET')).status, 403);
  const denied = fixture({ authorize: async () => null });
  assert.equal((await denied.send(zip, 'GET')).status, 403);
  const failed = fixture({
    authorize: async () => {
      throw new Error('unavailable');
    },
  });
  assert.equal((await failed.send(zip, 'GET')).status, 503);
});

test('a caller cannot substitute the authority ETag on a publication write', async () => {
  const previousETag = '"' + 'a'.repeat(32) + '"';
  const { send, calls } = fixture({
    authorize: async () => ({ ...record, previousETag }),
  });
  assert.equal((await send(current)).status, 412);
  assert.equal(
    (
      await send(current, 'PUT', {
        'If-Match': '"' + 'b'.repeat(32) + '"',
        'If-None-Match': null,
      })
    ).status,
    412
  );
  assert.equal(calls.length, 0);
});

test('expired identity and a bad small record checksum cannot reach storage', async () => {
  let reads = 0;
  const expiry = fixture({
    clock: () => (++reads === 1 ? now : now + 1000),
    authorize: async () => ({ ...record, until: now + 2000 }),
  });
  assert.equal((await expiry.send(zip)).status, 403);
  assert.equal(expiry.calls.length, 0);
  const corrupt = fixture({
    authorize: async () => ({
      ...record,
      files: { ...record.files, receipt: { ...file, sha256: 'a'.repeat(64) } },
    }),
  });
  assert.equal(
    (
      await corrupt.send(`publication-receipts/${version}.json`, 'PUT', {
        'Content-Type': 'application/json',
      })
    ).status,
    400
  );
  const withdrawal = fixture({
    authorize: async () => ({ ...record, action: 'withdraw' }),
  });
  assert.equal(
    (await withdrawal.send(zip, 'PUT', { 'X-Nightly-Action': 'withdraw' }))
      .status,
    403
  );
  assert.equal(withdrawal.calls.length, 0);
});
