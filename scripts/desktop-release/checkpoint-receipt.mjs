import assert from 'node:assert/strict';
import { verify } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { selectCanary, validateTransport } from './checkpoint-selection.mjs';
import { checkpoint, digest } from './stable-checkpoint.mjs';

// Caller supplies protected policy and a durable, atomic consume-once operation.
export async function verifyOffline({ raw, signature, ciphertext }, policy) {
  const {
    dir,
    repo,
    issuer,
    challenge,
    clock,
    consume,
    agePath,
    ageDigest,
    identity,
  } = policy;
  const { item, fresh } = authenticate(
    raw,
    signature,
    issuer,
    challenge,
    clock
  );
  const selection = selectCanary(dir, repo);
  assert.deepEqual(item.selection, selection, 'wrong selection');
  const { target } = checkpoint(dir);
  requireSource(repo, selection.tree);
  requireSource(repo, target.reviewedSource + '^{tree}');
  const receiptSha256 = digest(raw);
  assert.equal(digest(readFileSync(agePath)), ageDigest, 'decoder mismatch');
  const result = await validateTransport(
    dir,
    repo,
    item,
    ciphertext,
    async (bytes) => {
      fresh();
      assert.equal(
        await consume(challenge, item.end, receiptSha256),
        true,
        'challenge unavailable'
      );
      fresh();
      assert.equal(
        digest(readFileSync(agePath)),
        ageDigest,
        'decoder mismatch'
      );
      const path = mkdtempSync(join(tmpdir(), 'offline-canary-'));
      try {
        const file = join(path, 'fixture.age');
        writeFileSync(file, bytes, { flag: 'wx', mode: 0o600 });
        const frame = execFileSync(agePath, ['-d', '-i', '-', file], {
          input: identity,
          env: { PATH: '/usr/bin:/bin' },
          maxBuffer: selection.engine.size + 16384,
          timeout: 60000,
          stdio: ['pipe', 'pipe', 'pipe'],
        });
        fresh();
        return frame;
      } finally {
        rmSync(path, { recursive: true, force: true });
      }
    }
  );
  return { ...result, receiptSha256 };
}
export function requireSource(repo, tree) {
  assert.match(tree, /^[a-f0-9]{40}(?:\^\{tree\})?$/u);
  try {
    // Check all blobs, including those outside the small set of release inputs.
    execFileSync(
      '/usr/bin/git',
      [
        '--no-replace-objects',
        '-C',
        repo,
        'rev-list',
        '--objects',
        '--missing=error',
        tree,
      ],
      {
        env: {
          GIT_NO_LAZY_FETCH: '1',
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: '/dev/null',
        },
        stdio: ['ignore', 'ignore', 'pipe'],
        timeout: 60000,
      }
    );
  } catch {
    throw new Error('incomplete source');
  }
}
export function authenticate(raw, signature, issuer, challenge, clock) {
  assert.equal(issuer.type, 'public');
  assert.equal(issuer.asymmetricKeyType, 'ed25519');
  assert.ok(Buffer.isBuffer(raw) && raw.length <= 16384);
  assert.ok(verify(null, raw, issuer, signature), 'invalid signature');
  const item = JSON.parse(raw);
  assert.deepEqual(
    Buffer.from(JSON.stringify(item)),
    raw,
    'noncanonical receipt'
  );
  assert.equal(item.purpose, 'canary-offline-v1', 'wrong purpose');
  assert.match(challenge, /^[a-f0-9]{64}$/u);
  assert.equal(item.challenge, challenge, 'wrong challenge');
  const fresh = () => {
    const now = clock();
    assert.ok([now, item.start, item.end].every(Number.isSafeInteger));
    assert.ok(
      item.start <= now && now < item.end && item.end - item.start <= 300000,
      'invalid window'
    );
  };
  fresh();
  return { item, fresh };
}
