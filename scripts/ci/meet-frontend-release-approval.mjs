import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MEET_APPROVAL_MAX_AGE_MS = 30 * 60_000;

const repository = fileURLToPath(new URL('../..', import.meta.url));
const keyPath = 'scripts/ci/meet-release-authority.pem';

function authorityKey(source) {
  assert.ok(/^[a-f0-9]{40}$/u.test(source), 'Invalid Meet release source');
  const git = (args) =>
    execFileSync('git', ['-C', repository, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  const entry = git(['ls-tree', source, '--', keyPath]);
  assert.ok(
    /^100644 blob [a-f0-9]{40}\tscripts\/ci\/meet-release-authority\.pem\n$/u.test(
      entry
    ),
    'Meet release authority requires a regular public key in the pinned source'
  );
  return createPublicKey(git(['show', `${source}:${keyPath}`]));
}

export function canonicalApproval(approval) {
  const { worker, source, digest, version, run, attempt, expires } = approval;
  return JSON.stringify({
    worker,
    source,
    digest,
    version,
    run,
    attempt,
    expires,
  });
}

export function buildOutputDigest(root) {
  const hash = createHash('sha256');
  function visit(directory, prefix) {
    const entries = readdirSync(directory, { withFileTypes: true });
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const name = prefix + entry.name;
      const file = join(directory, entry.name);
      if (entry.isDirectory()) {
        visit(file, name + '/');
      } else {
        assert.ok(entry.isFile(), 'Unexpected Build Output entry type');
        const digest = createHash('sha256')
          .update(readFileSync(file))
          .digest('hex');
        hash.update(JSON.stringify([name, digest]) + '\n');
      }
    }
  }
  visit(root, '');
  return hash.digest('hex');
}

export function approvedOverride(
  token,
  expected,
  { key, now = Date.now() } = {}
) {
  if (!token) return undefined;
  const [encoded, signature, extra] = token.split('.');
  assert.ok(
    /^[A-Za-z0-9_-]+$/u.test(encoded) &&
      typeof signature === 'string' &&
      /^[A-Za-z0-9_-]+$/u.test(signature) &&
      extra === undefined,
    'Invalid Meet release approval encoding'
  );
  const payload = Buffer.from(encoded, 'base64url');
  const signatureBytes = Buffer.from(signature, 'base64url');
  assert.ok(
    payload.toString('base64url') === encoded &&
      signatureBytes.length === 64 &&
      signatureBytes.toString('base64url') === signature,
    'Invalid Meet release approval signature encoding'
  );
  const publicKey = key ?? authorityKey(expected.source);
  assert.equal(
    publicKey.asymmetricKeyType,
    'ed25519',
    'Invalid authority key type'
  );
  assert.ok(
    verify(null, payload, publicKey, signatureBytes),
    'Invalid Meet release approval signature'
  );
  let approval;
  try {
    approval = JSON.parse(payload.toString('utf8'));
  } catch {
    throw new Error('Invalid Meet release approval JSON');
  }
  assert.ok(
    approval && Buffer.from(canonicalApproval(approval)).equals(payload),
    'Meet release approval must use the exact canonical JSON schema'
  );
  assert.ok(
    approval.worker === 'tuturuuu-meet' &&
      /^[a-f0-9]{40}$/u.test(expected.source) &&
      /^[a-f0-9]{64}$/u.test(expected.digest) &&
      /^[1-9][0-9]*$/u.test(expected.run) &&
      /^[1-9][0-9]*$/u.test(expected.attempt) &&
      approval.source === expected.source &&
      approval.digest === expected.digest &&
      approval.run === expected.run &&
      approval.attempt === expected.attempt &&
      Number.isSafeInteger(approval.expires) &&
      approval.expires > now &&
      approval.expires <= now + MEET_APPROVAL_MAX_AGE_MS &&
      (expected.expires === undefined ||
        approval.expires === expected.expires) &&
      /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(approval.version),
    'Meet release approval does not match this artifact, run or validity window'
  );
  return approval.version;
}

export function verifyReleaseTuple(token, prepared, context, options) {
  assert.ok(token, 'Missing Meet release approval');
  assert.ok(
    prepared?.worker === 'tuturuuu-meet' &&
      prepared.source === context.source &&
      prepared.run === context.run &&
      prepared.attempt === context.attempt &&
      Number.isSafeInteger(prepared.expires),
    'Meet approval tuple does not match this workflow run'
  );
  const version = approvedOverride(token, prepared, options);
  assert.ok(
    version === prepared.version,
    'Meet approval does not match the serving version'
  );
  return version;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    assert.equal(process.argv[2], 'verify-tuple');
    verifyReleaseTuple(
      process.env.MEET_SCRIPT_API_APPROVAL,
      JSON.parse(process.env.MEET_APPROVAL_PREFLIGHT ?? 'null'),
      {
        source: process.env.SOURCE_SHA,
        run: process.env.GITHUB_RUN_ID,
        attempt: process.env.GITHUB_RUN_ATTEMPT,
      }
    );
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
