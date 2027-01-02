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
import { FORMATS } from '../../apps/desktop/app/src/main/this-mac/formats.ts';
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
import { admit, recheckSource } from './ci-main.mjs';
import { greenFixture, registerFixture } from './green-fixture.mjs';
import { storeFormats } from './ci-pin.mjs';
import { ownerRecipient } from './ci-transport.mjs';
import {
  checkConfig,
  currentHead,
  requireCheckedHead,
  prepareSnapshot,
  replaceSnapshot,
} from './ci-snapshot.mjs';

const time = 1700000000000;
const on = async (path) => {
  assert.equal(path, 'git/ref/tags/switch/canary-owner-on');
  return { ref: 'refs/tags/switch/canary-owner-on' };
};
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
    source: String(number).padStart(40, 'a'),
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
    CANARY_SOURCE: event.source,
    CANARY_OWNER_ENABLED: 'true',
    CANARY_OWNER_RECEIVER: 'true',
    CANARY_FEED_REPLACE: 'true',
    CANARY_MINIMUM_BUILD: '47',
    CANARY_BUILD_RESULT: 'success',
    CANARY_ADMISSION_RESULT: 'success',
    CANARY_SIGN_RESULT: 'success',
    CANARY_EVIDENCE: JSON.stringify(event),
    CANARY_ZIP_SHA256: event.archive,
    CANARY_OWNER_RECIPIENT: identity('a'),
    CANARY_FEED_BOOTSTRAP: 'false',
    CANARY_CHECKED_HEAD: 'a'.repeat(40),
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

test('the checks expect every format that the app opens', () => {
  assert.equal(storeFormats, FORMATS.join(' '));
});

test('finished app must have its native pin, identity and compatible formats', (t) => {
  const { event } = release(t);
  const info = {
    CFBundleIdentifier: ID,
    CFBundleExecutable: PRODUCT,
    TuturuuuBuild: '48',
    TuturuuuStoreFormats: storeFormats,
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
  for (const value of ['True', ' true', '1', 'false', '', undefined]) {
    const bad = { CANARY_OWNER_RECEIVER: value };
    assert.throws(() => authorizeSeal({ ...signingJob, ...bad }, policy, age));
    assert.throws(() => authorize({ ...env, ...bad }, 'canary-approval'));
  }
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
    CANARY_SOURCE: 'b'.repeat(40),
    GITHUB_EVENT_NAME: 'push',
    GITHUB_WORKFLOW_REF: 'other',
    CANARY_ADMISSION_RESULT: 'failure',
    CANARY_BUILD_RESULT: 'skipped',
    CANARY_SIGN_RESULT: 'cancelled',
    CANARY_OWNER_ENABLED: 'false',
    CANARY_CHECKED_HEAD: '',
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

test('empty bootstrap updates an existing feed but cannot create one', async (t) => {
  const keys = signing();
  const first = release(t, 48, keys);
  const initial = memory();
  const start = {
    ...first.env,
    CANARY_FEED_BOOTSTRAP: 'true',
    CANARY_CHECKED_HEAD: 'empty',
  };
  prepareSnapshot(start, initial, first.incoming, time);
  const next = release(t, 49, keys);
  for (const value of ['', undefined, 'false']) {
    const env = { ...next.env, CANARY_FEED_BOOTSTRAP: value };
    const store = memory(initial.files);
    assert.throws(() => currentHead(env, memory(), time));
    assert.throws(() =>
      candidate({ ...env, CANARY_CHECKED_HEAD: 'empty' }, next.cipher, time)
    );
    const prior = currentHead(env, store, time);
    assert.equal(prior.source, first.env.CANARY_SOURCE);
    requireCheckedHead(env, prior.head);
    const incoming = { file: next.file, ...approval(env, next.cipher, time) };
    await replaceSnapshot(
      env,
      store,
      incoming,
      async () => {},
      () => time,
      on
    );
    assert.equal(store.current(), 'b'.repeat(40));
  }
  for (const value of ['true', 'True', '1', ' true'])
    assert.throws(() =>
      candidate(
        { ...next.env, CANARY_FEED_BOOTSTRAP: value },
        next.cipher,
        time
      )
    );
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
      CANARY_CHECKED_HEAD: previous ? 'a'.repeat(40) : 'empty',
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
    GITHUB_REPOSITORY: env.GITHUB_REPOSITORY,
    GITHUB_REF: env.GITHUB_REF,
    GITHUB_REF_PROTECTED: env.GITHUB_REF_PROTECTED,
    GITHUB_WORKFLOW_REF: env.GITHUB_WORKFLOW_REF,
    GITHUB_RUN_ATTEMPT: env.GITHUB_RUN_ATTEMPT,
    GITHUB_RUN_ID: env.GITHUB_RUN_ID,
    GITHUB_RUN_NUMBER: env.GITHUB_RUN_NUMBER,
    GITHUB_SHA: env.GITHUB_SHA,
    CANARY_FEED_REPLACE: 'true',
    GITHUB_JOB: 'canary-withdraw',
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    CANARY_WITHDRAW: 'true',
    CANARY_OWNER_WITHDRAW_ENABLED: 'true',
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
  for (const key of ['CANARY_OWNER_WITHDRAW_ENABLED', 'CANARY_FEED_REPLACE'])
    for (const value of [undefined, '', 'false', 'True'])
      assert.throws(() =>
        authorize({ ...withdraw, [key]: value }, 'canary-withdraw')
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
  env.CANARY_CHECKED_HEAD = 'empty';
  const store = memory();
  let writes = 0;
  store.replace = () => {
    writes++;
  };
  let now = time;
  const publish = (check) =>
    replaceSnapshot(env, store, incoming, check, () => now, on);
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
  env.CANARY_CHECKED_HEAD = 'empty';
  const run = (store) =>
    replaceSnapshot(
      env,
      store,
      incoming,
      async () => {},
      () => time,
      on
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

test('admit, authorize sealing and sign an offer for the pinned green parent as main advances', async (t) => {
  const { env, cipher, event } = release(t);
  const dispatch = 'e'.repeat(40);
  const clock = {
    ...env,
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_SHA: dispatch,
    CANARY_EXPECTED_SHA: dispatch,
    CANARY_CLOCK: 'true',
    CANARY_CLOCK_ENABLED: 'true',
    CANARY_DISPATCH: 'true',
    CANARY_PUBLIC_VERSION: '',
    CANARY_UPDATE_TEST: 'false',
  };
  let current = dispatch;
  let last;
  const checks = greenFixture(dispatch, event.source, 'c'.repeat(40), (run) => {
    if (run.head_sha === dispatch)
      Object.assign(run, { status: 'queued', conclusion: null });
  });
  const read = async (path) => {
    const register = registerFixture(path, event.source);
    if (register) return register;
    if (path === 'branches/main')
      return { name: 'main', protected: true, commit: { sha: current } };
    last = path;
    if (path.startsWith('git/ref/')) return on(path);
    if (path.startsWith('actions/workflows/desktop-nightly-release.yaml/'))
      return {
        workflow_runs: [{ id: Number(env.GITHUB_RUN_ID) }],
        total_count: 1,
      };
    if (path.startsWith('compare/')) {
      const [from, to] = path.slice(8).split('...');
      assert.ok([dispatch, event.source].includes(from));
      assert.ok([dispatch, current].includes(to));
      return {
        status: 'ahead',
        merge_base_commit: { sha: from },
        behind_by: 0,
        files: [{ filename: 'docs/news.md' }],
      };
    }
    if (current !== dispatch && path.startsWith('actions/workflows/'))
      assert.ok(path.endsWith('&head_sha=' + event.source));
    return checks(path);
  };
  const selected = await admit(clock, read);
  assert.equal(selected.decision, 'selected');
  assert.equal(selected.source, event.source);
  for (const job of ['canary-sign', 'canary-approval']) {
    current = (job === 'canary-sign' ? '1' : '2').repeat(40);
    const stage = { ...clock, GITHUB_JOB: job, CANARY_SOURCE: selected.source };
    await recheckSource(stage, read);
    // The approval job reads the delivery switch, after everything else.
    assert.equal(
      last === 'git/ref/tags/switch/canary-owner-on',
      job === 'canary-approval'
    );
    if (job === 'canary-approval')
      for (const answer of Object.values(closed))
        await assert.rejects(
          recheckSource(stage, (path) =>
            path.startsWith('git/ref/') ? answer() : read(path)
          ),
          /Owner delivery is off/u
        );
    await assert.rejects(
      recheckSource(
        stage,
        (path) =>
          registerFixture(path, selected.source, Date.now(), 'failure') ??
          read(path)
      ),
      /security-hold: register-failed/u
    );
    if (job === 'canary-sign')
      authorizeSeal(stage, hash('policy'), hash('age'));
    else {
      const { bytes, signature } = approval(stage, cipher, time);
      assert.equal(
        approved(bytes, signature, env.CANARY_APPROVAL_PUBLIC, 'arm64', time)
          .source,
        selected.source
      );
      assert.throws(() =>
        approval({ ...stage, CANARY_SOURCE: dispatch }, cipher, time)
      );
    }
    for (const bad of [
      { CANARY_CLOCK: 'false', CANARY_CLOCK_ENABLED: 'false' },
      { CANARY_EXPECTED_SHA: selected.source },
      { CANARY_SOURCE: '' },
    ])
      assert.throws(() => authorize({ ...stage, ...bad }, job));
  }
});

const closed = {
  missing: async () => {
    throw new Error('Canary admission HTTP 404');
  },
  unreadable: async () => {
    throw new TypeError('fetch failed');
  },
  empty: async () => null,
  'a list of similar tags': async () => [
    { ref: 'refs/tags/switch/canary-owner-on' },
  ],
  'another tag': async () => ({ ref: 'refs/tags/switch/canary-owner-only' }),
};

test('a switch that is off, missing or unreadable stops the feed write', async (t) => {
  const { env, incoming } = release(t);
  env.CANARY_FEED_BOOTSTRAP = 'true';
  env.CANARY_CHECKED_HEAD = 'empty';
  for (const [name, read] of Object.entries(closed)) {
    const store = memory();
    await assert.rejects(
      replaceSnapshot(
        env,
        store,
        incoming,
        async () => {},
        () => time,
        read
      ),
      /Owner delivery is off/u,
      name
    );
    assert.equal(store.current(), '', name);
  }
  // Switched off while the snapshot was prepared: the last read decides.
  const store = memory();
  let open = true;
  await assert.rejects(
    replaceSnapshot(
      env,
      store,
      incoming,
      async () => {
        open = false;
      },
      () => time,
      (path) => (open ? on(path) : closed.missing())
    ),
    /Owner delivery is off/u
  );
  assert.equal(store.current(), '');
});

test('a withdrawal does not need the delivery switch', async (t) => {
  const { env } = release(t);
  const store = memory(new Map());
  await replaceSnapshot(
    {
      ...env,
      GITHUB_JOB: 'canary-withdraw',
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      CANARY_WITHDRAW: 'true',
      CANARY_OWNER_WITHDRAW_ENABLED: 'true',
      CANARY_EXPECTED_HEAD: store.head,
    },
    store,
    undefined,
    async () => {},
    () => time,
    () => assert.fail('read')
  );
  assert.equal(store.current(), store.commit());
});
