import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { selectCanary } from './checkpoint-selection.mjs';
import { frameService } from '../desktop-canary/shared-input.mjs';
import { digest } from './stable-checkpoint.mjs';
import {
  authenticate,
  requireSource,
  verifyOffline,
} from './checkpoint-receipt.mjs';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
test('missing source blob stops offline selection', (t) => {
  const path = mkdtempSync(join(tmpdir(), 'receipt-source-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  const git = (args, input) =>
    execFileSync('/usr/bin/git', ['-C', path, ...args], {
      input,
      encoding: 'utf8',
    }).trim();
  git(['init', '--bare', '--quiet', '--object-format=sha1']);
  const tree = git(
    ['mktree', '--missing'],
    '100644 blob ' + '1'.repeat(40) + '\tmissing\n'
  );
  assert.throws(() => requireSource(path, tree), /incomplete source/);
});
test('independent signed receipt scope, encoding and lifetime', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const challenge = 'a'.repeat(64);
  const check = (change = {}, suffix = '') => {
    const raw = Buffer.from(
      JSON.stringify({
        challenge,
        purpose: 'canary-offline-v1',
        start: 100,
        end: 200,
        ...change,
      }) + suffix
    );
    return authenticate(
      raw,
      sign(null, raw, privateKey),
      publicKey,
      challenge,
      () => 150
    );
  };
  assert.throws(() => check({ purpose: 'other' }), /wrong purpose/);
  assert.throws(() => check({}, ' '), /noncanonical receipt/);
  assert.throws(() => check({ end: 300101 }), /invalid window/);
  assert.throws(() => check({ challenge: 'b'.repeat(64) }), /wrong challenge/);
  check();
});
const {
  STABLE_CHECKPOINT_DIR: dir,
  STABLE_PRIVATE_REPO: repo,
  CANARY_OFFLINE_SERVICE: folder,
  CANARY_AGE_PATH: agePath,
  CANARY_AGE_SHA256: ageDigest,
  CANARY_KEYGEN_PATH: keygen,
} = process.env;
const configured = [dir, repo, folder, agePath, ageDigest, keygen].every(
  Boolean
);
test(
  'offline signed receipt with ephemeral age identity',
  { skip: !configured && process.env.CANARY_REQUIRE_PROTECTED !== '1' },
  async () => {
    assert.ok(configured, 'protected inputs missing');
    assert.equal(digest(readFileSync(agePath)), ageDigest);
    const selection = selectCanary(dir, repo);
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const identity = execFileSync(keygen, [], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const recipient = execFileSync(keygen, ['-y'], {
      input: identity,
      encoding: 'utf8',
    }).trim();

    const ciphertext = execFileSync(agePath, ['-r', recipient], {
      input: frameService(folder, selection.engine),
      maxBuffer: 110000000,
    });
    const challenge = randomBytes(32).toString('hex');
    const raw = Buffer.from(
      JSON.stringify({
        selection,
        challenge,
        purpose: 'canary-offline-v1',
        start: 100,
        end: 200,
        size: ciphertext.length,
        sha256: digest(ciphertext),
      })
    );
    const signature = sign(null, raw, privateKey);
    let used = false;
    const policy = {
      dir,
      repo,
      identity,
      agePath,
      ageDigest,
      challenge,
      issuer: publicKey,
      clock: () => 150,
      consume: async () => !used && (used = true),
    };
    const run = (p = {}, r = {}) =>
      verifyOffline({ raw, signature, ciphertext, ...r }, { ...policy, ...p });
    await assert.rejects(run({ clock: () => 200 }), /invalid window/);
    await assert.rejects(run({ clock: () => 99 }), /invalid window/);
    await assert.rejects(run({ challenge: '0'.repeat(64) }), /wrong challenge/);
    await assert.rejects(
      run({ issuer: generateKeyPairSync('ed25519').publicKey }),
      /invalid signature/
    );
    await assert.rejects(run({ ageDigest: 'wrong' }), /decoder mismatch/);
    await assert.rejects(
      run({}, { signature: Buffer.alloc(64) }),
      /invalid signature/
    );
    const other = Buffer.from(
      JSON.stringify({
        ...JSON.parse(raw),
        selection: { ...selection, source: 'bad' },
      })
    );
    await assert.rejects(
      run({}, { raw: other, signature: sign(null, other, privateKey) }),
      /wrong selection/
    );
    ciphertext[0] ^= 1;
    await assert.rejects(run(), {
      code: 'ERR_ASSERTION',
      actual: digest(ciphertext),
      expected: JSON.parse(raw).sha256,
    });
    ciphertext[0] ^= 1;
    assert.equal(used, false);
    let at = 150;
    await assert.rejects(
      run({
        clock: () => at,
        consume: async () => {
          at = 201;
          return true;
        },
      }),
      /invalid window/
    );
    const result = await run();
    assert.equal(result.receiptSha256, digest(raw));
    assert.equal(digest(result.engineBytes), selection.engine.sha256);
    await assert.rejects(run(), /challenge unavailable/);
  }
);
