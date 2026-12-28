import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import test from 'node:test';
import {
  checkVisibility,
  currentHead,
  feedTarget,
  pinnedTarget,
  readHead,
  remoteGit,
  requireCheckedHead,
} from './ci-snapshot.mjs';

const tip = 'd'.repeat(40);
const source = 'a'.repeat(40);
const next = 'b'.repeat(40);
const now = 1700000000000;
const host =
  'ssh-ed25519 ' +
  Buffer.concat([
    Buffer.from('0000000b7373682d6564323535313900000020', 'hex'),
    Buffer.alloc(32, 7),
  ]).toString('base64');
const settings = {
  CANARY_FEED_REPO: 'example/owner',
  CANARY_FEED_HOST_KEY: host,
};

function fixture() {
  const keys = generateKeyPairSync('ed25519');
  const publicKey = keys.publicKey.export({ format: 'pem', type: 'spki' });
  const env = {
    ...settings,
    GITHUB_RUN_NUMBER: '28',
    GITHUB_SHA: 'c'.repeat(40),
    CANARY_SOURCE: next,
    CANARY_APPROVAL_PUBLIC: publicKey,
  };
  const bytes = Buffer.from(
    JSON.stringify({
      schema: 1,
      audience: 'owner',
      channel: 'desktop-canary',
      minimumBuild: '47',
      target: 'darwin-arm64',
      source,
      expires: now - 1,
      size: 12,
      archive: '1'.repeat(64),
      pin: {
        arch: 'arm64',
        build: '48',
        cdHash: '2'.repeat(40),
        sha256: '3'.repeat(64),
      },
      cipher: { size: 55, sha256: '4'.repeat(64), chunks: ['4'.repeat(64)] },
    })
  );
  const signature = sign(null, bytes, keys.privateKey);
  const store = {
    head: tip,
    withdrawn: false,
    read(name, limit) {
      assert.ok(['offer.json', 'offer.sig'].includes(name));
      const value = name === 'offer.json' ? bytes : signature;
      assert.ok(value.length <= limit);
      return value;
    },
  };
  return { env, store, signature };
}

test('use only the exact SSH feed, host key and signed receiver policy', () => {
  const { env } = fixture();
  const pin = createHash('sha256')
    .update(
      JSON.stringify({
        repository: settings.CANARY_FEED_REPO,
        hostKey: host,
        approvalPem: env.CANARY_APPROVAL_PUBLIC,
      })
    )
    .digest('hex');
  assert.deepEqual(pinnedTarget(env, pin), {
    url: 'git@github.com:example/owner.git',
    visibility: 'https://api.github.com/repos/example/owner',
    knownHosts: 'github.com ' + host + '\n',
  });
  const pem = env.CANARY_APPROVAL_PUBLIC;
  assert.deepEqual(
    pinnedTarget({ ...env, CANARY_APPROVAL_PUBLIC: pem.trimEnd() }, pin),
    pinnedTarget(env, pin)
  );
  for (const invalid of [
    pem + pem,
    pem + '\n',
    fixture().env.CANARY_APPROVAL_PUBLIC,
    generateKeyPairSync('x25519').publicKey.export({
      type: 'spki',
      format: 'pem',
    }),
    generateKeyPairSync('ed25519').privateKey.export({
      type: 'pkcs8',
      format: 'pem',
    }),
  ])
    assert.throws(() =>
      pinnedTarget({ ...env, CANARY_APPROVAL_PUBLIC: invalid }, pin)
    );
  assert.throws(() => pinnedTarget(env, null));
  assert.throws(() =>
    pinnedTarget({ ...env, CANARY_FEED_REPO: 'example/other' }, pin)
  );
  assert.throws(() =>
    pinnedTarget({ ...env, CANARY_APPROVAL_PUBLIC: 'bad' }, pin)
  );
  for (const name of [
    'tutur3u/platform',
    'Tutur3u/PlatForm',
    'example/owner.git',
    'example/owner/ref',
    'example/../owner',
    'git@host:example/owner',
    'example/owner?x',
    'example/owner\n',
    '',
  ])
    assert.throws(() => feedTarget({ ...env, CANARY_FEED_REPO: name }));
  for (const value of [
    undefined,
    host + '\nother',
    host + ' comment',
    'ssh-ed25519 ' + 'A'.repeat(68),
    'ssh-rsa bogus',
  ])
    assert.throws(() => feedTarget({ ...env, CANARY_FEED_HOST_KEY: value }));
});

test('accept only anonymous 404, never a redirect, public feed or API failure', async () => {
  const target = feedTarget(settings);
  let calls = 0;
  await checkVisibility(target, async (url, options) => {
    calls++;
    assert.equal(url, 'https://api.github.com/repos/example/owner');
    assert.deepEqual(Object.keys(options).sort(), [
      'cache',
      'credentials',
      'method',
      'redirect',
      'signal',
    ]);
    assert.equal(options.method, 'GET');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.equal(options.cache, 'no-store');
    assert.ok(options.signal instanceof AbortSignal);
    return { status: 404, redirected: false };
  });
  assert.equal(calls, 1);
  for (const status of [200, 204, 301, 302, 401, 403, 429, 500, 503])
    await assert.rejects(checkVisibility(target, async () => ({ status })));
  await assert.rejects(
    checkVisibility(target, async () => ({
      status: 404,
      redirected: true,
    }))
  );
  await assert.rejects(
    checkVisibility(target, async () => {
      throw new Error('offline');
    })
  );
});

test('nonempty feed must expose only main as the default at one exact tip', () => {
  const rows = [
    'ref: refs/heads/main\tHEAD',
    tip + '\tHEAD',
    tip + '\trefs/heads/main',
  ];
  const text = rows.join('\n') + '\n';
  assert.equal(readHead(''), '');
  assert.equal(readHead(text), tip);
  for (const other of [
    text.replace('main', 'alternate'),
    text.replace(tip, source),
    text + tip + '\trefs/tags/extra\n',
    text + rows[2],
    text.toUpperCase(),
    rows[2],
    '\n',
  ])
    assert.throws(() => readHead(other));
});

test('each Git operation gets an isolated, expiring agent with stdin-only key', () => {
  // Not valid SSH material. Never invoke an agent, Git or a network client.
  const key = [
    '-----BEGIN OPENSSH PRIVATE KEY-----',
    'c3ludGhldGlj',
    '-----END OPENSSH PRIVATE KEY-----',
  ].join('\n');
  const dir = '/tmp/synthetic';
  const args = ['ls-remote', '--symref', feedTarget(settings).url];
  let input;
  const result = remoteGit(dir, {}, key, args, (program, argv, options) => {
    assert.equal(program, '/usr/bin/ssh-agent');
    assert.deepEqual(argv.slice(0, 4), ['-t', '300', '/bin/sh', '-c']);
    assert.deepEqual(argv.slice(-args.length), args);
    assert.match(argv[4], /ssh-add -t 300 - /u);
    assert.match(argv[4], /ED25519/u);
    assert.match(argv[4], /exec \/usr\/bin\/git "\$@" <\/dev\/null/u);
    const { env } = options;
    assert.equal(env.SSH_AUTH_SOCK, undefined);
    assert.equal(env.SSH_ASKPASS_REQUIRE, 'never');
    for (const flag of [
      '-F /dev/null',
      'ForwardAgent=no',
      'IdentityFile=none',
      'HostKeyAlgorithms=ssh-ed25519',
      'StrictHostKeyChecking=yes',
      'GlobalKnownHostsFile=/dev/null',
      'UserKnownHostsFile=' + dir + '/known_hosts',
    ])
      assert.ok(env.GIT_SSH_COMMAND.includes(flag));
    assert.ok(!JSON.stringify([argv, env]).includes('c3ludGhldGlj'));
    input = options.input;
    assert.equal(input.toString(), key + '\n');
    return 'synthetic';
  });
  assert.equal(result, 'synthetic');
  assert.ok(input.every((value) => value === 0));
  const fail = () => {
    throw new Error('private transport details');
  };
  assert.throws(() => remoteGit(dir, {}, key, args, fail), {
    message: 'Private feed SSH operation failed',
  });
  for (const invalid of ['', key + '\n' + key, 'ssh-ed25519 fake'])
    assert.throws(() => remoteGit(dir, {}, invalid, args, fail), /refused/u);
  assert.throws(() => remoteGit('/tmp/x;bad', {}, key, args, fail), /refused/u);
});

test('precheck authenticates even expired history and returns the signed source', () => {
  const { env, store, signature } = fixture();
  assert.deepEqual(currentHead(env, store, now), { head: tip, source });
  for (const fields of [
    { CANARY_SOURCE: undefined },
    { CANARY_SOURCE: source },
    { CANARY_SOURCE: 'not-a-sha' },
    { GITHUB_RUN_NUMBER: '27' },
    { GITHUB_RUN_NUMBER: '26' },
    { CANARY_FEED_BOOTSTRAP: 'true' },
    { CANARY_APPROVAL_PUBLIC: fixture().env.CANARY_APPROVAL_PUBLIC },
  ])
    assert.throws(() => currentHead({ ...env, ...fields }, store, now));
  assert.throws(() => currentHead(env, { ...store, withdrawn: true }, now));
  signature[0] ^= 1;
  assert.throws(() => currentHead(env, store, now));
});

test('publication rejects missing, changed and bootstrapped precheck heads', () => {
  const { env } = fixture();
  const initial = { ...env, CANARY_FEED_BOOTSTRAP: 'true' };
  assert.deepEqual(currentHead(initial, { head: '' }, now), {
    head: 'empty',
    source: null,
  });
  assert.throws(() => currentHead(env, { head: '' }, now));
  requireCheckedHead({ ...initial, CANARY_CHECKED_HEAD: 'empty' }, '');
  requireCheckedHead({ ...env, CANARY_CHECKED_HEAD: tip }, tip);
  assert.throws(() => requireCheckedHead(env, tip));
  assert.throws(() => requireCheckedHead({ CANARY_CHECKED_HEAD: source }, tip));
  assert.throws(() => requireCheckedHead({ CANARY_CHECKED_HEAD: 'empty' }, ''));
  assert.throws(() =>
    requireCheckedHead({ ...initial, CANARY_CHECKED_HEAD: tip }, tip)
  );
  assert.throws(() =>
    requireCheckedHead({ ...initial, CANARY_CHECKED_HEAD: 'empty' }, tip)
  );
});
