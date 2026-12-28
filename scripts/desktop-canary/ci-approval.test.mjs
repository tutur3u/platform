import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { approved } from '../../apps/desktop/app/src/main/private-update/approval.ts';
import {
  ID,
  PRODUCT,
} from '../../apps/desktop/app/src/main/private-update/policy.ts';
import {
  approval,
  authorize,
  authorizeSeal,
  candidate,
  chunkSize,
  describe,
  hash,
  signedApp,
  snapshotArchive,
} from './ci-approval.mjs';
import { ownerRecipient } from './ci-transport.mjs';
import {
  checkConfig,
  prepareSnapshot,
  privateTarget,
  readHead,
  replaceSnapshot,
} from './ci-snapshot.mjs';

const time = 1700000000000;
const day = 86400000;
const identity = (c) => 'age1' + c.repeat(58);
const signing = () =>
  generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

function release(t, number = 48, keys = signing(), now = time) {
  const dir = mkdtempSync(join(tmpdir(), 'offer-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'sample.age');
  const bytes = Buffer.from('synthetic ciphertext ' + number);
  writeFileSync(file, bytes);
  const cipher = describe(file);
  const event = {
    run: '100' + number,
    source: 'a'.repeat(40),
    sealed: now,
    recipient: hash(identity('a')),
    archive: hash('zip'),
    size: 3,
    cipher,
    pin: {
      build: String(number),
      arch: 'arm64',
      cdHash: 'b'.repeat(40),
      sha256: hash('resources'),
    },
  };
  const env = {
    GITHUB_REPOSITORY: 'tutur3u/platform',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_WORKFLOW_REF:
      'tutur3u/platform/.github/workflows/desktop-nightly-release.yaml@refs/heads/main',
    GITHUB_REF_PROTECTED: 'true',
    GITHUB_RUN_ATTEMPT: '1',
    GITHUB_JOB: 'canary-approval',
    GITHUB_EVENT_NAME: 'schedule',
    GITHUB_RUN_ID: event.run,
    GITHUB_RUN_NUMBER: String(number - 21),
    GITHUB_SHA: event.source,
    CANARY_OWNER_ENABLED: 'true',
    CANARY_MINIMUM_BUILD: '47',
    CANARY_BUILD_RESULT: 'success',
    CANARY_ADMISSION_RESULT: 'success',
    CANARY_SIGN_RESULT: 'success',
    CANARY_EVIDENCE: JSON.stringify(event),
    CANARY_ZIP_SHA256: event.archive,
    CANARY_OWNER_RECIPIENT: identity('a'),
    CANARY_RELEASE_RECEIPT: [
      'owner',
      event.run,
      event.source,
      String(number),
      '47',
      event.archive,
      event.recipient,
    ].join(':'),
    CANARY_APPROVAL_KEY: keys.privateKey,
    CANARY_APPROVAL_PUBLIC: keys.publicKey,
  };
  const incoming = { file, ...approval(env, cipher, now) };
  return { env, event, keys, cipher, incoming, file, bytes };
}

function memory(prior) {
  const head = prior ? 'a'.repeat(40) : '';
  const files = new Map();
  let tip = head;
  return {
    head,
    files,
    withdrawn: prior?.has('withdrawn') ?? false,
    read: (name) => prior.get(name),
    add: (name, bytes) => files.set(name, bytes),
    current: () => tip,
    commit: () => 'b'.repeat(40),
    replace: (next) => {
      tip = next;
    },
  };
}

test('reject offline return and signer recipients, including commented copies', () => {
  const keys = ['a', 'd', 'c'].map(identity);
  assert.equal(ownerRecipient(...keys), keys[0]);
  for (const device of [keys[1], '# device\n' + keys[2], keys.join('\n'), ''])
    assert.throws(() => ownerRecipient(device, keys[1], keys[2]));
  assert.throws(() => ownerRecipient(keys[0], keys[2], keys[2]));
  assert.throws(() =>
    ownerRecipient('age1pq1' + 'a'.repeat(100), keys[1], keys[2])
  );
});

test('finished app must have its native pin, identity and compatible formats', (t) => {
  const { event } = release(t);
  const info = {
    CFBundleIdentifier: ID,
    CFBundleExecutable: PRODUCT,
    TuturuuuBuild: '48',
    TuturuuuStoreFormats: '1 2 3 4 5 6 7 8 9',
    LumenDataFormat: '23',
  };
  assert.deepEqual(signedApp(info, event.pin, '48'), event.pin);
  for (const key of Object.keys(info))
    assert.throws(() =>
      signedApp({ ...info, [key]: 'wrong' }, event.pin, '48')
    );
  assert.throws(() => signedApp(info, { ...event.pin, arch: 'x64' }, '48'));
});

test('publication switches cannot seal a receiver-disabled successor', (t) => {
  const { env } = release(t);
  const signingJob = {
    ...env,
    GITHUB_JOB: 'canary-sign',
    CANARY_OWNER_RECEIVER: 'true',
    CANARY_FEED_REPLACE: 'true',
  };
  const policy = hash('policy');
  const age = hash('age');
  assert.throws(
    () => authorizeSeal(signingJob, null, null),
    /Owner update refused/
  );
  assert.throws(() => authorizeSeal(signingJob, policy, null));
  assert.throws(() => authorizeSeal(signingJob, null, age));
  authorizeSeal(signingJob, policy, age);
});

test('refuse missing approval, mismatched run, source, build, artifact or recipient', (t) => {
  const { env, cipher, event } = release(t);
  const bad = {
    GITHUB_JOB: 'canary-sign',
    GITHUB_RUN_ATTEMPT: '2',
    GITHUB_RUN_ID: '401',
    GITHUB_REPOSITORY: 'fork/platform',
    GITHUB_REF_PROTECTED: 'false',
    GITHUB_REF: 'refs/heads/other',
    GITHUB_RUN_NUMBER: '28',
    GITHUB_SHA: 'b'.repeat(40),
    GITHUB_EVENT_NAME: 'push',
    GITHUB_WORKFLOW_REF: 'other',
    CANARY_ADMISSION_RESULT: 'failure',
    CANARY_BUILD_RESULT: 'skipped',
    CANARY_SIGN_RESULT: 'cancelled',
    CANARY_OWNER_ENABLED: 'false',
    CANARY_RELEASE_RECEIPT: '',
    CANARY_ZIP_SHA256: hash('other'),
    CANARY_OWNER_RECIPIENT: identity('d'),
    CANARY_MINIMUM_BUILD: '46',
  };
  for (const [name, value] of Object.entries(bad)) {
    for (const field of [undefined, value])
      assert.throws(
        () => candidate({ ...env, [name]: field }, cipher, time),
        name
      );
  }
  assert.throws(() =>
    candidate(env, { ...cipher, sha256: hash('other') }, time)
  );
  assert.throws(() => candidate(env, cipher, time - 1));
  assert.throws(() => candidate(env, cipher, time + day));
  assert.throws(() =>
    approval(
      { ...env, CANARY_APPROVAL_KEY: signing().privateKey },
      cipher,
      time
    )
  );
  const dispatch = {
    ...env,
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    CANARY_DISPATCH: 'true',
    CANARY_UPDATE_TEST: 'false',
    CANARY_EXPECTED_SHA: event.source,
  };
  authorize(dispatch, 'canary-approval');
  assert.throws(() =>
    authorize({ ...dispatch, CANARY_UPDATE_TEST: 'true' }, 'canary-approval')
  );
});

test('receiver verifies the exact offer and rejects expiry and tampering', (t) => {
  const { incoming, env, cipher, event } = release(t);
  const read = (bytes, now) =>
    approved(
      bytes,
      incoming.signature,
      env.CANARY_APPROVAL_PUBLIC,
      'arm64',
      now
    );
  const record = read(incoming.bytes, time);
  assert.deepEqual(record.cipher, cipher);
  assert.equal(record.archive, event.archive);
  assert.equal(record.expires, time + day);
  assert.throws(() => read(incoming.bytes, time + day));
  assert.throws(() =>
    read(Buffer.from(JSON.stringify({ ...record, audience: 'all' })), time)
  );
});

test('chunk boundaries, links, oversized and empty input', (t) => {
  const { file } = release(t);
  symlinkSync(file, file + '.link');
  assert.throws(() => describe(file + '.link'));
  truncateSync(file, 0);
  assert.throws(() => describe(file));
  truncateSync(file, 8 * chunkSize + 1);
  assert.throws(() => describe(file));
  truncateSync(file, chunkSize + 1);
  const lengths = [];
  const cipher = describe(file, (part) => lengths.push(part.length));
  assert.deepEqual(lengths, [chunkSize, 1]);
  assert.equal(cipher.chunks[1], hash(Buffer.alloc(1)));
});

test('snapshot keeps only two verified releases even when prior has expired', (t) => {
  const keys = signing();
  let previous;
  let last;
  for (const number of [48, 49, 50]) {
    const now = time + (number - 48) * day;
    const current = release(t, number, keys, now);
    const store = memory(previous);
    const env = {
      ...current.env,
      CANARY_FEED_BOOTSTRAP: previous ? 'false' : 'true',
    };
    prepareSnapshot(env, store, current.incoming, now);
    assert.equal(store.files.size, previous ? 6 : 3);
    assert.deepEqual(
      store.files.get(current.cipher.sha256 + '/0'),
      current.bytes
    );
    if (last)
      assert.deepEqual(
        store.files.get('previous/' + last.cipher.sha256 + '/0'),
        last.bytes
      );
    previous = store.files;
    last = current;
  }
  assert.throws(() =>
    prepareSnapshot(last.env, memory(previous), last.incoming, time + 2 * day)
  );
  const next = release(t, 51, keys, time + 2 * day);
  previous.set(last.cipher.sha256 + '/0', Buffer.from('bad'));
  assert.throws(() =>
    prepareSnapshot(next.env, memory(previous), next.incoming, time + 2 * day)
  );
});

test('withdrawal is explicit, tip-bound and sticky', (t) => {
  const { env, incoming } = release(t);
  const store = memory(new Map());
  const withdraw = {
    ...env,
    GITHUB_JOB: 'canary-withdraw',
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    CANARY_WITHDRAW: 'true',
    CANARY_EXPECTED_HEAD: store.head,
  };
  assert.throws(() => prepareSnapshot(env, store, undefined, time));
  assert.throws(() =>
    prepareSnapshot(
      { ...withdraw, CANARY_EXPECTED_HEAD: 'd'.repeat(40) },
      store,
      undefined,
      time
    )
  );
  prepareSnapshot(withdraw, store, undefined, time);
  assert.deepEqual([...store.files.keys()], ['withdrawn']);
  assert.throws(() =>
    prepareSnapshot(env, memory(store.files), incoming, time)
  );
  assert.throws(() => prepareSnapshot(env, memory(), incoming, time));
});

test('changed head, expiry before replacement and changed ciphertext block publication', async (t) => {
  const { env, incoming, file } = release(t);
  env.CANARY_FEED_BOOTSTRAP = 'true';
  const store = memory();
  let writes = 0;
  store.replace = () => {
    writes++;
  };
  let now = time;
  const publish = (check) =>
    replaceSnapshot(env, store, incoming, check, () => now);
  await assert.rejects(
    publish(() => {
      now += day;
    })
  );
  now = time;
  await assert.rejects(
    publish(() => {
      store.current = () => 'a'.repeat(40);
    })
  );
  store.current = () => '';
  writeFileSync(file, 'other');
  await assert.rejects(publish(() => {}));
  assert.equal(writes, 0);
});

test('single private repository and branch, no fork or relaxed visibility', () => {
  const env = { CANARY_FEED_REPO: 'example/owner', CANARY_FEED_ID: '123' };
  const info = {
    full_name: env.CANARY_FEED_REPO,
    id: 123,
    default_branch: 'main',
    private: true,
    visibility: 'private',
    archived: false,
    disabled: false,
    permissions: { push: true },
    fork: false,
  };
  assert.equal(
    privateTarget(env, info),
    'https://github.com/example/owner.git'
  );
  for (const name of Object.keys(info))
    assert.throws(() => privateTarget(env, { ...info, [name]: undefined }));
  const ref = 'a'.repeat(40) + '\trefs/heads/main';
  assert.equal(readHead(ref), 'a'.repeat(40));
  assert.throws(() => readHead(ref + '\n' + ref));
});

test('only publisher identity is read from global Git configuration', () => {
  const keys = 'user.name\0user.email\0';
  checkConfig(keys, 'publisher', 'publisher');
  for (const name of [
    'url.example.pushinsteadof',
    'core.hookspath',
    'include.path',
    'user.name',
  ])
    assert.throws(() =>
      checkConfig(keys + name + '\0', 'publisher', 'publisher')
    );
  assert.throws(() => checkConfig(keys, 'other', 'publisher'));
});

test('read back the exact replacement and never retry ambiguous writes', async (t) => {
  const { env, incoming } = release(t);
  env.CANARY_FEED_BOOTSTRAP = 'true';
  const run = (store) =>
    replaceSnapshot(
      env,
      store,
      incoming,
      async () => {},
      () => time
    );
  const ok = memory();
  await run(ok);
  assert.equal(ok.current(), ok.commit());
  for (const throws of [true, false]) {
    let writes = 0;
    const store = memory();
    store.replace = () => {
      writes++;
      if (throws) throw new Error('response lost');
    };
    await assert.rejects(run(store));
    assert.equal(writes, 1);
  }
});

test('inspection and encryption share the measured private copy', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sealed-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const original = join(dir, 'archive');
  const copy = join(dir, 'snapshot');
  writeFileSync(original, 'approved');
  snapshotArchive(original, copy, hash('approved'));
  writeFileSync(original, 'changed');
  assert.equal(readFileSync(copy, 'utf8'), 'approved');
  assert.throws(() => snapshotArchive(original, copy, hash('changed')));
  assert.throws(() =>
    snapshotArchive(original, join(dir, 'other'), hash('approved'))
  );
});
