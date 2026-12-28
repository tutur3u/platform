import assert from 'node:assert/strict';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  assertCandidate,
  assertUploadedNext,
} from './web-vinext-hosted-candidate.mjs';
import { sameUploader } from './web-vinext-hosted-leftover.mjs';
import { listFiles, sha256 } from './web-vinext-sealed-artifact.mjs';

export const UPLOAD_FAILED =
  'Version upload failed; inspect provider state before retry';
export const UPLOAD_RETRY_BLOCKED =
  'Version upload retry blocked; inspect provider state before retry';
export const TRANSPORT_FAILED = 'Cloudflare request transport failed';

export async function retryVersionLag(action) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await action();
    } catch (error) {
      if (
        attempt >= 3 ||
        error.status !== 404 ||
        !error.codes?.includes(100146)
      )
        throw error;
      await delay(2 ** attempt * 1000);
    }
  }
}

export function assertOutputModules(outputDir, expectedModules) {
  assert.ok(
    lstatSync(outputDir).isDirectory(),
    'expected upload output directory'
  );
  assert.ok(Object.keys(expectedModules).length, 'missing sealed module list');
  const found = Object.fromEntries(
    listFiles(outputDir)
      .filter((name) => /\.(?:m?js|wasm)$/u.test(name))
      .map((name) => [name, sha256(readFileSync(join(outputDir, name)))])
  );
  assert.deepEqual(
    found,
    expectedModules,
    'Uploaded module bytes differ from seal'
  );
}

export async function readLiveModules({
  fetcher,
  url,
  headers,
  expectedModules,
  mismatchMessage = 'Live module bytes differ from seal',
}) {
  let response;
  try {
    response = await fetcher(url, {
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(25_000),
    });
  } catch {
    throw new Error(TRANSPORT_FAILED);
  }
  assert.ok(response.ok, 'Could not read live module content');
  assert.match(
    response.headers.get('content-type') ?? '',
    /^multipart\/form-data;/iu
  );
  let form;
  try {
    form = await response.formData();
  } catch {
    throw new Error(TRANSPORT_FAILED);
  }
  const found = {};
  for (const [key, part] of form) {
    const name = typeof part === 'string' ? key : part.name || key;
    assert.ok(!Object.hasOwn(found, name), 'Duplicate live module name');
    let bytes;
    if (typeof part === 'string') {
      bytes = part;
    } else {
      try {
        bytes = Buffer.from(await part.arrayBuffer());
      } catch {
        throw new Error(TRANSPORT_FAILED);
      }
    }
    found[name] = sha256(bytes);
  }
  assert.deepEqual(found, expectedModules, mismatchMessage);
}

/**
 * Reconciles a failed version upload subprocess only when our single-shot
 * upload guard recorded a version POST and live Cloudflare readback proves
 * the exact direct-successor candidate was committed inside this upload's
 * window by the serving uploader with identical metadata, settings, and live
 * module bytes. Fails closed otherwise.
 */
export async function reconcileLostUpload({
  target,
  before,
  output,
  expectedModules,
  ledger,
  retryBlocked,
  uploadStartedAt,
  uploadFinishedAt,
  active,
  latest,
  readVersion,
  recentVersions,
  parity,
  readModules,
}) {
  const uploadError = existsSync(retryBlocked)
    ? UPLOAD_RETRY_BLOCKED
    : UPLOAD_FAILED;
  if (!existsSync(ledger) || !existsSync(output)) {
    throw new Error(uploadError);
  }
  assertOutputModules(output, expectedModules);
  const previous = before.projected ?? before.version;
  const previousId = before.latestId ?? before.version.id;
  try {
    assert.equal((await active()).id, before.deployment.id);
    const latestId = await latest();
    assert.notEqual(latestId, previousId);
    const candidate = await readVersion(latestId);
    assert.ok(
      Number.isSafeInteger(previous.number) &&
        candidate.number === previous.number + 1
    );
    const created = Date.parse(candidate.metadata?.created_on);
    assert.ok(
      Number.isFinite(created) &&
        uploadStartedAt <= created &&
        created <= uploadFinishedAt
    );
    assert.ok(sameUploader(candidate, before.version));
    assertCandidate(target, before, candidate);
    assertUploadedNext(await recentVersions(), candidate.id, previousId);
    await parity(candidate);
    await readModules();
    assert.equal(await latest(), candidate.id);
    assert.equal((await active()).id, before.deployment.id);
    return candidate;
  } catch {
    throw new Error(uploadError);
  }
}
