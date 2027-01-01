import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { build, rootConfig, workers } from './build.mjs';
import { bucket, LIMIT, plan, publish, sign } from './upload.mjs';

const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const zip = (content) => Buffer.from(`PK\x03\x04${content}`);
const pack = (content) => [`hotel/4/${sha256(zip(content))}.zip`, zip(content)];

/** Writes files to a new folder and lists all of them as approved. */
async function folder(t, entries, change = (list) => list) {
  const directory = await mkdtemp(join(tmpdir(), 'lumen-packs-'));
  t.after(() => rm(directory, { recursive: true }));
  for (const [path, bytes] of entries) {
    await mkdir(join(directory, dirname(path)), { recursive: true });
    await writeFile(join(directory, path), bytes);
  }
  const list = entries.map(([path, bytes]) => `${sha256(bytes)}  ${path}`);
  return { directory, list: `${change(list).join('\n')}\n` };
}

/** A bucket in memory that honours the conditions of a request. */
function store(initial = {}) {
  const files = new Map(Object.entries(initial));
  const writes = [];
  const call = async (method, key, headers = {}, body) => {
    const old = files.get(key);
    const etag = old && `"${sha256(old)}"`;
    if (method === 'GET')
      return old
        ? new Response(old, { headers: { etag } })
        : new Response(null, { status: 404 });
    assert.equal(method, 'PUT');
    if (
      (headers['if-none-match'] === '*' && old) ||
      (headers['if-match'] && headers['if-match'] !== etag)
    )
      return new Response(null, { status: 412 });
    files.set(key, body);
    writes.push([key, headers['content-type']]);
    return new Response(null);
  };
  return { call, files, writes };
}

const catalogue = (number) => [
  [`catalogue/${number}.json`, Buffer.from(`{"packs":[${number}]}`)],
  [`catalogue/${number}.json.sig`, Buffer.from('signature')],
];
const latest = (number) => [
  'catalogue/latest.json',
  Buffer.from(`{"number":${number}}`),
];
const planned = async (t, entries) => {
  const { directory, list } = await folder(t, entries);
  return plan(directory, list);
};

test('the signature matches the example that AWS publishes', () => {
  const headers = sign({
    method: 'GET',
    url: 'https://examplebucket.s3.amazonaws.com/test.txt',
    headers: { range: 'bytes=0-9' },
    date: new Date('2013-05-24T00:00:00Z'),
    region: 'us-east-1',
    key: {
      id: 'AKIAIOSFODNN7EXAMPLE',
      secret: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    },
  });
  assert.match(
    headers.authorization,
    /Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41$/u
  );
});

test('requests go to the one bucket and carry no token value', async () => {
  const seen = [];
  const token = { id: 'b'.repeat(32), value: 'fixture-value' };
  const call = bucket({
    account: 'a'.repeat(32),
    token,
    send: async (url, init) => {
      seen.push([url, init]);
      return new Response(null);
    },
  });
  await call('PUT', 'fixed/x', { 'if-none-match': '*' }, Buffer.from('x'));
  const [[url, init]] = seen;
  assert.equal(
    url,
    `https://${'a'.repeat(32)}.r2.cloudflarestorage.com/tuturuuu-lumen-packs/fixed/x`
  );
  assert.equal(init.redirect, 'error');
  assert.equal(init.headers['x-amz-content-sha256'], sha256('x'));
  assert.match(
    init.headers.authorization,
    /SignedHeaders=accept-encoding;host;if-none-match;/u
  );
  assert.ok(!JSON.stringify(init.headers).includes(token.value));
  assert.throws(() => bucket({ account: 'x', token }), /account/u);
  assert.throws(() => bucket({ account: 'a'.repeat(32) }), /token/u);
});

test('storage is asked for plain bytes, so a read keeps its strong ETag', async () => {
  const strong = `"${'c'.repeat(32)}"`;
  const call = bucket({
    account: 'a'.repeat(32),
    token: { id: 'b'.repeat(32), value: 'fixture-value' },
    // As storage does: a client that accepts compression gets a weak ETag.
    send: async (_url, init) =>
      new Response('{}', {
        headers: {
          etag:
            init.headers['accept-encoding'] === 'identity'
              ? strong
              : `W/${strong}`,
        },
      }),
  });
  const answer = await call('GET', 'current/latest.json');
  assert.equal(answer.headers.get('etag'), strong);
});

test('packs go first and latest.json goes last', async (t) => {
  const items = await planned(t, [latest(2), ...catalogue(2), pack('one')]);
  assert.deepEqual(
    items.map(({ path }) => path),
    [
      pack('one')[0],
      'catalogue/2.json',
      'catalogue/2.json.sig',
      'catalogue/latest.json',
    ]
  );
});

test('only approved files with the right name and content pass', async (t) => {
  const other = sha256('other');
  for (const [entries, reason, change] of [
    [[pack('a'), pack('b')], /is not the approved file/u, ([line]) => [line]],
    [[pack('a')], /is missing/u, (list) => [...list, `${other}  b.zip`]],
    [[pack('a')], /wrong or repeated/u, (list) => [...list, ...list]],
    [
      [pack('a')],
      /is not the approved file/u,
      ([line]) => [line.replace(/^\w+/u, other)],
    ],
    [[[`hotel/4/${other}.zip`, zip('a')]], /SHA-256 in its name/u],
    [[['hotel/4/notes.pdf', 'x']], /not a path that may be published/u],
    [[['notes.txt', 'x']], /not a path that may be published/u],
    [[[`hotel/4/${sha256('x')}.zip`, 'x']], /not a zip file/u],
    [[[`hotel/4/${sha256('x')}.webp`, 'x']], /not a WebP picture/u],
    [[['catalogue/1.json', '{']], SyntaxError],
    [[['catalogue/1.json', '']], /empty or larger/u],
    [[], /nothing to publish/u],
  ]) {
    const { directory, list } = await folder(t, entries, change);
    await assert.rejects(plan(directory, list), reason);
  }
  assert.equal(LIMIT, 100_000_000);
  const { directory, list } = await folder(t, [pack('a')]);
  await symlink('/dev/null', join(directory, 'link'));
  await assert.rejects(plan(directory, list), /not a regular file/u);
});

test('a second run uploads nothing', async (t) => {
  const { call, writes } = store();
  const items = await planned(t, [pack('one'), ...catalogue(1), latest(1)]);
  await publish(items, call);
  assert.deepEqual(writes, [
    [`fixed/${pack('one')[0]}`, 'application/zip'],
    ['fixed/catalogue/1.json', 'application/json'],
    ['fixed/catalogue/1.json.sig', 'text/plain; charset=utf-8'],
    ['current/catalogue/latest.json', 'application/json'],
  ]);
  assert.ok((await publish(items, call)).every((x) => /^unchanged /u.test(x)));
  assert.equal(writes.length, 4);
});

test('a published file is never replaced', async (t) => {
  const { call, files, writes } = store({
    'fixed/catalogue/1.json': Buffer.from('{}'),
  });
  await assert.rejects(
    publish(await planned(t, catalogue(1)), call),
    /already published with other bytes/u
  );
  assert.deepEqual(writes, []);
  // Someone else publishes between the read and the write.
  const late = async (method, key, ...rest) => {
    if (method === 'PUT') files.set(key, Buffer.from('theirs'));
    return call(method, key, ...rest);
  };
  await assert.rejects(
    publish(await planned(t, [pack('one')]), late),
    /failed with 412/u
  );
  assert.equal(String(files.get(`fixed/${pack('one')[0]}`)), 'theirs');
});

test('latest.json names a published catalogue and never goes back', async (t) => {
  const { call, files } = store();
  await assert.rejects(
    publish(await planned(t, [latest(1)]), call),
    /must be published first/u
  );
  await publish(await planned(t, [...catalogue(1), latest(1)]), call);
  await publish(await planned(t, [...catalogue(2), latest(2)]), call);
  assert.equal(
    String(files.get('current/catalogue/latest.json')),
    '{"number":2}'
  );
  await assert.rejects(
    publish(await planned(t, [latest(1)]), call),
    /already names a newer/u
  );
  for (const content of ['{"number":"1"}', '{"number":0}', '{}', 'null', '[]'])
    await assert.rejects(
      publish(await planned(t, [['catalogue/latest.json', content]]), call),
      /must be exactly/u
    );
});

test('latest.json is not replaced when it changed in between', async (t) => {
  const { call, files } = store();
  await publish(await planned(t, [...catalogue(1), latest(1)]), call);
  const items = await planned(t, [...catalogue(2), latest(2)]);
  const late = (method, key, ...rest) => {
    if (method === 'PUT' && key.startsWith('current/'))
      files.set(key, latest(3)[1]);
    return call(method, key, ...rest);
  };
  await assert.rejects(publish(items, late), /failed with 412/u);
  assert.deepEqual(files.get('current/catalogue/latest.json'), latest(3)[1]);
});

test('a file that is stored differently stops the run', async (t) => {
  const { call } = store();
  const damaged = (method, key, headers, body) =>
    call(method, key, headers, body && Buffer.from('damaged'));
  await assert.rejects(
    publish(await planned(t, [pack('one')]), damaged),
    /not stored as sent/u
  );
});

test('each Worker is private apart from its route and keeps no logs', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'lumen-packs-build-'));
  t.after(() => rm(directory, { recursive: true }));
  for (const [which, binding] of [
    ['packs', 'PACKS'],
    ['downloads', 'DOWNLOADS'],
  ]) {
    const output = await build(which, join(directory, which));
    const read = async (path) => JSON.parse(await readFile(join(output, path)));
    assert.deepEqual(await read('config.json'), rootConfig);
    const config = await read('workers/default/worker.config.json');
    assert.deepEqual(config, workers[which]);
    assert.equal(config.name, `tuturuuu-lumen-${which}`);
    assert.deepEqual(config.env, {
      [binding]: { type: 'r2', name: `tuturuuu-lumen-${which}` },
    });
    assert.equal(config.workersDev, false);
    assert.equal(config.previewUrls, false);
    assert.equal(config.observability.enabled, false);
    assert.equal(config.triggers, undefined);
    for (const name of Object.keys(config.manifest.modules))
      assert.deepEqual(
        await readFile(join(output, 'workers/default/bundle', name)),
        await readFile(new URL(name, import.meta.url))
      );
    await assert.rejects(build(which, join(directory, which)), {
      code: 'EEXIST',
    });
  }
  await assert.rejects(build('toString', join(directory, 'x')), /Name packs/u);
});
