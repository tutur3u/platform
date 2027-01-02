import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { DOMAINS, parseTree, readBackupRules } from './backup-rules.mjs';
import {
  assertDamageIsNoticed,
  compareRecordings,
  describeUnchanged,
  missingEvidence,
} from './compare.mjs';
import {
  madeUpSession,
  readDataStoreString,
  readSecureValue,
  readStringPrefs,
  SESSION_KEY,
  sealValue,
  secureEntryName,
  setDataStoreString,
  wrapStorageKey,
  writeStringPrefs,
} from './flutter-state.mjs';
import { isCertificate, readKeystore } from './keystore.mjs';
import { offlineNote, openChanges, sealChanges } from './offline-changes.mjs';
import { answer, signOutScopes } from './stand-in.mjs';
import { isShown, parseBounds, parseNodes, Screen } from './ui.mjs';

const recording = () => ({
  files: {
    'data/files/guest/guest_documents_v1.hive': { sha256: 'a1', size: 10 },
    'data/files/profileInstalled': { sha256: 'b1', size: 24 },
    'data/code_cache/x': { sha256: 'c1', size: 1 },
  },
  keys: { alias: 'k1' },
});

test('equal recordings pass and additions are only listed', () => {
  const after = recording();
  after.files['data/files/new'] = { sha256: 'd', size: 1 };
  after.keys.second = 'k2';
  assert.deepEqual(compareRecordings(recording(), after), {
    problems: [],
    platform: [],
    newFiles: ['data/files/new'],
    newKeys: ['second'],
  });
});

test('platform markers are reported without failing', () => {
  const after = recording();
  after.files['data/files/profileInstalled'].sha256 = 'b2';
  delete after.files['data/code_cache/x'];
  const result = compareRecordings(recording(), after);
  assert.deepEqual(result.problems, []);
  assert.equal(result.platform.length, 2);
  assert.equal(
    describeUnchanged(recording(), result),
    '1 of 3 Flutter files and 1 keystore key are identical; 2 platform markers changed: data/code_cache/x: missing, data/files/profileInstalled: content changed'
  );
  assert.equal(
    describeUnchanged(recording(), compareRecordings(recording(), recording())),
    'all 3 Flutter files and 1 keystore key are identical'
  );
});

test('any changed, resized or lost user file or key is a problem', () => {
  const guest = 'data/files/guest/guest_documents_v1.hive';
  assertDamageIsNoticed(recording(), guest, 'alias');
  const after = recording();
  after.files[guest].size = 11;
  assert.deepEqual(compareRecordings(recording(), after).problems, [
    `${guest}: size 10 became 11`,
  ]);
});

test('an empty first recording is not evidence', () => {
  assert.deepEqual(
    missingEvidence({ files: {}, keys: {} }, { files: ['f'], keys: ['a'] }),
    ['f', 'key a']
  );
});

test('preferences round trip through the Android XML format', () => {
  const entries = { 'a"&<b': 'line\nnext', plain: 'text' };
  assert.deepEqual(readStringPrefs(writeStringPrefs(entries)), entries);
});

test('a stored session can be read back only with its key', () => {
  const key = randomBytes(16);
  const session = madeUpSession();
  const xml = writeStringPrefs({
    [secureEntryName(SESSION_KEY)]: sealValue(key, session),
  });
  assert.equal(readSecureValue(xml, key, SESSION_KEY), session);
  assert.equal(readSecureValue(xml, key, 'other'), null);
  assert.throws(() => readSecureValue(xml, randomBytes(16), SESSION_KEY));
  assert.match(JSON.parse(session).user.email, /\.invalid$/u);
});

test('the storage key is wrapped with SHA-256 and MGF1 SHA-1', () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const folder = mkdtempSync(path.join(tmpdir(), 'upgrade-key-'));
  try {
    const file = path.join(folder, 'public.pem');
    const privateFile = path.join(folder, 'private.pem');
    writeFileSync(file, publicKey);
    writeFileSync(privateFile, privateKey);
    const key = randomBytes(16);
    const wrapped = Buffer.from(wrapStorageKey(key, file), 'base64');
    const unwrap = (mgf) =>
      execFileSync(
        'openssl',
        [
          'pkeyutl',
          '-decrypt',
          '-inkey',
          privateFile,
          '-pkeyopt',
          'rsa_padding_mode:oaep',
          '-pkeyopt',
          'rsa_oaep_md:sha256',
          '-pkeyopt',
          `rsa_mgf1_md:${mgf}`,
        ],
        { input: wrapped, stdio: ['pipe', 'pipe', 'ignore'] }
      );
    assert.deepEqual(unwrap('sha1'), key);
    assert.throws(() => unwrap('sha256'));
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test('one launch preference changes and the others stay', () => {
  const long = 'x'.repeat(300);
  let store = setDataStoreString(Buffer.alloc(0), 'other', long);
  store = setDataStoreString(store, 'mode', 'account');
  store = setDataStoreString(store, 'mode', 'guest');
  assert.equal(readDataStoreString(store, 'mode'), 'guest');
  assert.equal(readDataStoreString(store, 'other'), long);
  store = setDataStoreString(store, 'mode', null);
  assert.equal(readDataStoreString(store, 'mode'), null);
  assert.equal(readDataStoreString(store, 'other'), long);
  assert.throws(() => readDataStoreString(store.subarray(0, 40), 'other'));
});

test('screen nodes keep their identifier, label and centre', () => {
  const nodes = parseNodes(
    '<node text="" resource-id="keptDataNotice" class="android.view.View" content-desc="A &amp; B&#10;c" package="p" bounds="[0,10][100,30]"><node text="x" resource-id="" class="android.widget.EditText" content-desc="" package="p" bounds="[1,1][3,3]" /></node>'
  );
  assert.equal(nodes.length, 2);
  assert.equal(nodes[0].id, 'keptDataNotice');
  assert.equal(nodes[0].label, 'A & B\nc');
  assert.deepEqual([nodes[0].x, nodes[0].y], [50, 20]);
  assert.equal(parseBounds('nonsense'), null);
  assert.equal(nodes.find(isShown('A')), nodes[0]);
  assert.equal(nodes.find(isShown('x')), undefined);
});

test('the stand-in tells a local sign-out from one that ends all sessions', () => {
  const reply = (method, path) =>
    answer(method, new URL(path, 'https://stand-in.invalid'));
  assert.deepEqual(
    signOutScopes([
      'POST https://a.invalid/auth/v1/logout?scope=local 204',
      'POST https://a.invalid/auth/v1/token?grant_type=refresh_token 200',
      'refused connection: reset',
      'POST https://a.invalid/auth/v1/logout 204',
    ]),
    ['local', 'global']
  );
  assert.equal(reply('POST', '/auth/v1/token?grant_type=password').status, 400);
  assert.equal(reply('GET', '/unknown').status, 404);
  const session = JSON.parse(
    reply('POST', '/auth/v1/token?grant_type=refresh_token').body
  );
  assert.ok(session.expires_at > Date.now() / 1000);
  // The app compares the person of both answers.
  const first = JSON.parse(reply('POST', '/api/v1/auth/password-login').body);
  assert.equal(first.session.user.id, session.user.id);
});

test('keystore entries with 64-bit numbers are read exactly', async (t) => {
  const { DatabaseSync } = await import('node:sqlite');
  const folder = mkdtempSync(path.join(tmpdir(), 'upgrade-keystore-'));
  t.after(() => rmSync(folder, { recursive: true }));
  const file = path.join(folder, 'keys.sqlite');
  const database = new DatabaseSync(file);
  // The columns of keystore2 that matter here. The first two row numbers
  // become equal when they are rounded to JavaScript numbers.
  database.exec(`
    CREATE TABLE keyentry (id INTEGER UNIQUE, key_type INTEGER, domain INTEGER,
      namespace INTEGER, alias BLOB, state INTEGER, km_uuid BLOB);
    CREATE TABLE blobentry (id INTEGER PRIMARY KEY, subcomponent_type INTEGER,
      keyentryid INTEGER, blob BLOB);
    INSERT INTO keyentry VALUES
      (2839583930869573305, 0, 0, 10174, 'first', 1, NULL),
      (2839583930869573306, 0, 0, 10174, 'second', 1, NULL),
      (-9223372036854775807, 0, 0, 10174, x'6e6567', 1, NULL),
      (7, 0, 0, 10174, 'deleted', 2, NULL),
      (8, 0, 0, 10175, 'another app', 1, NULL),
      (9, 0, 2, 10174, 'another domain', 1, NULL);
    INSERT INTO blobentry VALUES
      (9223372036854775806, 0, 2839583930869573305, x'aa'),
      (3, 1, 2839583930869573305, x'bb'),
      (4, 1, 2839583930869573306, x'cc');
  `);
  database.close();
  const entries = await readKeystore(file, 10174);
  const byAlias = Object.fromEntries(entries.map((e) => [e.alias, e]));
  assert.deepEqual(Object.keys(byAlias).sort(), ['first', 'neg', 'second']);
  assert.equal(byAlias.first.id, '2839583930869573305');
  assert.equal(byAlias.neg.id, '-9223372036854775807');
  const certificate = (alias) =>
    Buffer.from(byAlias[alias].parts.find(isCertificate).blob).toString('hex');
  assert.equal(certificate('first'), 'bb');
  assert.equal(certificate('second'), 'cc');
  assert.equal(byAlias.first.parts.length, 2);
});

test('a signed-in change survives the round trip through the Hive format', () => {
  const key = randomBytes(32);
  const change = offlineNote('person', 'Title \u00e9');
  const box = sealChanges(key, [change]);
  assert.deepEqual(openChanges(key, box), [change]);
  assert.throws(() => openChanges(randomBytes(32), box));
  box[box.length - 10] ^= 1;
  assert.throws(() => openChanges(key, box));
});

const ANDROID = 'http://schemas.android.com/apk/res/android:';
const manifest = (allow) => `N: android=http://schemas.android.com (line=2)
  E: manifest (line=2)
      E: application (line=73)
        A: ${ANDROID}allowBackup(0x01010280)=${allow} (Raw: "${allow}")
        A: ${ANDROID}dataExtractionRules(0x0101063e)=@xml/new (Raw: "@xml/new")
        A: ${ANDROID}fullBackupContent(0x010104eb)=@xml/old (Raw: "@xml/old")
          E: activity (line=80)
            A: ${ANDROID}allowBackup(0x01010280)=true (Raw: "true")`;
const rules = (indent) =>
  DOMAINS.map(
    (domain) =>
      `${indent}E: exclude (line=1)\n${indent}  A: path="." (Raw: ".")\n${indent}  A: domain="${domain}" (Raw: "${domain}")\n`
  ).join('');
const files = {
  new: `E: data-extraction-rules (line=1)
    E: cloud-backup (line=2)
${rules('        ')}    E: device-transfer (line=3)
${rules('        ')}`,
  old: `E: full-backup-content (line=1)\n${rules('    ')}`,
};
const problems = (changed, allow = 'false') =>
  readBackupRules(manifest(allow), (name) => ({ ...files, ...changed })[name])
    .problems.length;

test('backup rules pass only when every way to copy app data is shut', () => {
  assert.equal(parseTree(manifest('false')).length, 3);
  assert.equal(
    readBackupRules(manifest('false'), (n) => files[n]).facts.length,
    4
  );
  assert.equal(problems({}), 0);
  assert.equal(problems({}, 'true'), 1);
  for (const domain of DOMAINS) {
    const without = files.new.replaceAll(`"${domain}"`, '"other"');
    assert.equal(problems({ new: without }), 2, domain);
  }
  assert.equal(problems({ old: 'E: full-backup-content (line=1)' }), 1);
  const [cloudOnly] = files.new.split('    E: device-transfer');
  assert.equal(problems({ new: cloudOnly }), 1);
  assert.equal(
    problems({ new: files.new.replace('"database"', '"other"') }),
    1
  );
  assert.equal(
    problems({
      new: `${files.new}        E: include (line=9)\n          A: domain="file" (Raw: "file")\n`,
    }),
    1
  );
});

test('a released bundle that GitHub no longer has stops the run in plain words', () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'upgrade-bundle-'));
  const check = (reply, status = 0, run = '12') => {
    writeFileSync(path.join(folder, 'reply'), reply);
    writeFileSync(
      path.join(folder, 'gh'),
      `#!/bin/sh\ncat "${folder}/reply"\nexit ${status}\n`,
      { mode: 0o755 }
    );
    const script = new URL('./check-released-bundle.sh', import.meta.url);
    return spawnSync(
      'bash',
      [script.pathname, 'owner/repository', run, 'bundle'],
      {
        encoding: 'utf8',
        env: { ...process.env, PATH: `${folder}:${process.env.PATH}` },
      }
    );
  };
  const artifact = (expired) =>
    JSON.stringify({
      artifacts: [
        {
          created_at: '2026-10-03T06:38:00Z',
          expired,
          expires_at: '2027-01-01T06:38:00Z',
        },
      ],
    });
  try {
    assert.equal(check(artifact(false)).status, 0);
    for (const [result, reason] of [
      [check(artifact(true)), /bundle of run 12 expired on 2027-01-01/u],
      [check('{"artifacts":[]}'), /no artifact named bundle/u],
      [check('gh: Not Found (HTTP 404)', 1), /does not exist any more/u],
      [check('', 0, 'x'), /not a run number/u],
    ]) {
      assert.equal(result.status, 1);
      assert.match(result.stdout, reason);
      assert.match(result.stdout, /Start the workflow again with flutter_run/u);
    }
    const outage = check('gh: Bad Gateway (HTTP 502)', 1);
    assert.equal(outage.status, 1);
    assert.match(outage.stderr, /HTTP 502/u);
    assert.equal(outage.stdout, '');
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test('the workflow starts only by hand and keeps no React Native app', () => {
  const workflow = readFileSync(
    new URL(
      '../../.github/workflows/mobile-upgrade-test.yaml',
      import.meta.url
    ),
    'utf8'
  );
  const triggers = /^on:\n((?: .*\n|\n)+)/mu.exec(workflow)[1];
  assert.deepEqual(triggers.match(/^ {2}\w+(?=:)/gmu), ['  workflow_dispatch']);
  assert.doesNotMatch(workflow, /secrets\./u);
  const uploads = workflow.split('actions/upload-artifact@').slice(1);
  assert.equal(uploads.length, 1);
  assert.match(uploads[0], /name: next-flutter-bundle/u);
});

test('the upgrade requires a readable screen and checks that exact reading', async (t) => {
  const evidence = mkdtempSync(path.join(tmpdir(), 'upgrade-screen-'));
  t.after(() => rmSync(evidence, { recursive: true, force: true }));
  const node = (id) =>
    `<node resource-id="${id}" package="p" bounds="[0,0][10,10]" />`;
  let xml;
  const device = {
    shell(command) {
      if (!command.startsWith('cat ')) return '';
      if (!xml) throw new Error('unreadable');
      const current = xml;
      xml = null;
      return current;
    },
    screenshot: () => Buffer.alloc(0),
  };
  const screen = new Screen({ device, evidence, app: 'p' });
  const check = () => screen.requireNoWarning('home', 'openAccount', -1);
  await assert.rejects(check, /did not appear/);
  xml = node('emailField');
  await assert.rejects(check, /did not appear/);
  xml = node('openAccount') + node('keptDataNotice');
  await assert.rejects(check, /unexpected uninstall warning/);
  xml = node('openAccount');
  await check();
  assert.equal(
    readFileSync(path.join(evidence, 'home-screen.xml'), 'utf8'),
    node('openAccount')
  );
});
