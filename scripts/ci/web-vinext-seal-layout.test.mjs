import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fixtureApp, SHA } from './web-vinext-seal.fixture.mjs';
import {
  main as sealMain,
  nestSingleDownload,
  sealFamily,
} from './web-vinext-seal.mjs';
import {
  EXIT,
  main as verifyMain,
  SealError,
} from './web-vinext-sealed-artifact.mjs';

// The receipt job's download: actions/download-artifact extracts into
// <root>/<artifact-name>/ for several matches and into <root> for one match.

function sealedOut(t, family) {
  const { app, out } = fixtureApp(t, { family });
  sealFamily({ appDir: app, family, sha: SHA, outDir: out });
  return out;
}

function workDir(t) {
  const work = mkdtempSync(join(tmpdir(), 'web-vinext-layout-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  return work;
}

/** One matched artifact: its files land directly in the download root. */
function flatDownload(t, family) {
  const work = workDir(t);
  const root = join(work, 'sealed');
  renameSync(sealedOut(t, family), root);
  return { work, root };
}

/** Several matched artifacts: one directory per artifact name. */
function namedDownload(t, families) {
  const work = workDir(t);
  const root = join(work, 'sealed');
  mkdirSync(root);
  for (const family of families) {
    renameSync(sealedOut(t, family), join(root, `web-vinext-sealed-${family}`));
  }
  return { work, root };
}

/** The commands of the workflow's receipt step, in order. */
function receiptStep({ work, root }, families) {
  const receipt = join(work, 'receipt/receipt.json');
  sealMain(['layout', '--root', root, '--families', families], {});
  sealMain(
    [
      'receipt',
      '--sha',
      SHA,
      '--root',
      root,
      '--families',
      families,
      '--out',
      receipt,
    ],
    {}
  );
  assert.equal(verifyMain(['--receipt', receipt, root, SHA]), EXIT.ok);
  return JSON.parse(readFileSync(receipt, 'utf8'));
}

function assertCode(fn, code, pattern) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof SealError, String(error));
    assert.equal(error.code, code, error.message);
    assert.match(error.message, pattern);
    return true;
  });
}

test('a flattened single-family download gets a verified receipt', (t) => {
  const download = flatDownload(t, 'api-core');
  const receipt = receiptStep(download, 'api-core');
  assert.deepEqual(Object.keys(receipt.families), ['api-core']);
  assert.deepEqual(readdirSync(download.root), ['web-vinext-sealed-api-core']);
  assert.equal(existsSync(`${download.root}.flattened`), false);
});

test('a multi-family download keeps its named layout', (t) => {
  const download = namedDownload(t, ['api-core', 'api-ops']);
  assert.equal(
    nestSingleDownload(download.root, ['api-core', 'api-ops']),
    false
  );
  const receipt = receiptStep(download, 'api-core,api-ops');
  assert.deepEqual(Object.keys(receipt.families), ['api-core', 'api-ops']);
});

test('a single family in the named layout is left alone', (t) => {
  // A re-run can match the earlier receipt artifact too, so one family may
  // still download by name.
  const download = namedDownload(t, ['api-core']);
  const receiptDir = join(download.root, 'web-vinext-sealed-receipt');
  mkdirSync(receiptDir);
  writeFileSync(join(receiptDir, 'receipt.json'), '{}\n');
  const receipt = receiptStep(download, 'api-core');
  assert.deepEqual(Object.keys(receipt.families), ['api-core']);
});

test('a flattened download of another family is refused unmoved', (t) => {
  const download = flatDownload(t, 'api-ops');
  const before = readdirSync(download.root);
  assertCode(
    () => receiptStep(download, 'api-core'),
    EXIT.pin,
    /not sealed for family api-core/u
  );
  assert.deepEqual(readdirSync(download.root), before);
  assert.equal(existsSync(join(download.work, 'receipt')), false);
});

test('a relabelled seal.json still fails the full verification', (t) => {
  const download = flatDownload(t, 'api-ops');
  const sealPath = join(download.root, 'seal.json');
  const seal = JSON.parse(readFileSync(sealPath, 'utf8'));
  writeFileSync(sealPath, JSON.stringify({ ...seal, family: 'api-core' }));
  assertCode(
    () => receiptStep(download, 'api-core'),
    EXIT.pin,
    /worker name does not match/u
  );
  assert.equal(existsSync(join(download.work, 'receipt')), false);
});

test('a tampered or padded flattened download fails verification', (t) => {
  const changed = flatDownload(t, 'api-core');
  writeFileSync(join(changed.root, 'dry-run.log'), 'changed\n');
  assertCode(
    () => receiptStep(changed, 'api-core'),
    EXIT.tamper,
    /hash mismatch: dry-run\.log/u
  );
  const padded = flatDownload(t, 'api-core');
  writeFileSync(join(padded.root, 'extra.txt'), 'extra\n');
  assertCode(
    () => receiptStep(padded, 'api-core'),
    EXIT.tamper,
    /unsealed files present: extra\.txt/u
  );
});

test('a flattened download never satisfies several or no families', (t) => {
  const download = flatDownload(t, 'api-core');
  for (const expected of [['api-core', 'api-ops'], []]) {
    assertCode(
      () => nestSingleDownload(download.root, expected),
      EXIT.tamper,
      /flattened download cannot hold/u
    );
  }
});

test('mixed layouts and a symlinked seal.json are refused', (t) => {
  const mixed = flatDownload(t, 'api-core');
  mkdirSync(join(mixed.root, 'web-vinext-sealed-api-core'));
  assertCode(
    () => nestSingleDownload(mixed.root, ['api-core']),
    EXIT.tamper,
    /mixes the flattened and named layouts/u
  );
  const linked = flatDownload(t, 'api-core');
  renameSync(join(linked.root, 'seal.json'), join(linked.work, 'seal.json'));
  symlinkSync(join(linked.work, 'seal.json'), join(linked.root, 'seal.json'));
  const before = readdirSync(linked.root);
  assertCode(
    () => nestSingleDownload(linked.root, ['api-core']),
    EXIT.tamper,
    /not a regular file/u
  );
  assert.deepEqual(readdirSync(linked.root), before);
});

test('a seal.json that is a directory or not JSON is refused', (t) => {
  const { root } = flatDownload(t, 'api-core');
  const sealPath = join(root, 'seal.json');
  writeFileSync(sealPath, '{');
  assertCode(
    () => nestSingleDownload(root, ['api-core']),
    EXIT.usage,
    /not valid JSON/u
  );
  rmSync(sealPath);
  mkdirSync(sealPath);
  assertCode(
    () => nestSingleDownload(root, ['api-core']),
    EXIT.tamper,
    /not a regular file/u
  );
});

test('the seal is checked and read through one descriptor', () => {
  const source = readFileSync(
    new URL('./web-vinext-seal.mjs', import.meta.url),
    'utf8'
  );
  assert.match(source, /constants\.O_NOFOLLOW/u);
  assert.doesNotMatch(source, /\bl?statSync\(/u);
});

test('a download without any seal still fails the receipt', (t) => {
  const work = workDir(t);
  const root = join(work, 'sealed');
  mkdirSync(root);
  assertCode(
    () => receiptStep({ work, root }, 'api-core'),
    EXIT.usage,
    /seal\.json is missing/u
  );
});
