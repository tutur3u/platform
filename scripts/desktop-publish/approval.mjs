import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { OLDER, PUBLIC, RELEASE } from '../desktop-stable/contract.mjs';
import { noticeHash as notices } from '../desktop-stable/licences.mjs';
import { SOURCE } from '../desktop-stable/release-source.mjs';

export const digest = (bytes) =>
  createHash('sha256').update(bytes).digest('hex');
export const source = SOURCE;
/** The version that people have until this one is published. */
export const PREVIOUS_VERSION = Object.keys(OLDER).at(-1);

const inventory = readFileSync(
  new URL('./sources.json', import.meta.url),
  'utf8'
);
export const sources = JSON.parse(inventory);
assert.equal(sources.length, 17);
assert.equal(
  digest(inventory),
  'e0ee3c61046971d6129f6ad7eb729bd67b21e358d20a9803c22296686ec85b4b'
);
export const keys = [
  'current/latest.json',
  'native/releases.json',
  ...Object.keys(OLDER).flatMap((v) =>
    ['dmg', 'zip'].map((ext) => 'fixed/' + v + '/Tuturuuu-macos-arm64.' + ext)
  ),
  ...sources.map((f) => 'fixed/1.1.0/' + f.name),
].sort();
const hash = /^[a-f0-9]{64}$/u;
const id = /^[1-9]\d{0,18}$/u;
const sha = /^[a-f0-9]{40}$/u;
const valid = (value, pattern) => {
  assert.equal(typeof value, 'string');
  assert.match(value, pattern);
};
function instant(time) {
  assert.equal(new Date(time).toISOString(), time);
  return Date.parse(time);
}
export function decision(text, request, now = Date.now()) {
  valid(request.approval, hash);
  assert.equal(digest(text), request.approval);
  const value = JSON.parse(text);
  assert.equal(JSON.stringify(value), text);
  const { mode, tools, claim, latest_start, until, worker } = value;
  valid(tools, sha);
  valid(claim, /^[a-z0-9-]{8,64}$/u);
  valid(worker, /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u);
  assert.equal(mode, request.mode);
  assert.equal(tools, request.tools);
  assert.equal(claim, request.claim);
  assert.ok(now < instant(until));
  assert.ok(instant(latest_start) < instant(until));
  const common = { mode, tools, claim, latest_start, until, worker };
  if (mode === 'rollback') {
    assert.ok(!request.checked_run);
    valid(value.publication_run, id);
    valid(value.journal_sha256, hash);
    assert.equal(value.publication_run, request.run);
    assert.deepEqual(value, {
      ...common,
      publication_run: request.run,
      journal_sha256: value.journal_sha256,
    });
    return value;
  }
  assert.equal(mode, 'publish');
  if (request.checked_run) {
    valid(request.checked_run, id);
    assert.notEqual(request.checked_run, request.run);
    assert.equal(value.checked_run, request.checked_run);
  }

  const {
    licence,
    dispatch_sha,
    signing_sha,
    signing_approval,
    signing_claim,
    source_completed_at,
  } = value;
  const allowed = [
    `fixed/${RELEASE.version}/Tuturuuu-macos-arm64.dmg`,
    `fixed/${RELEASE.version}/Tuturuuu-macos-arm64.zip`,
  ];
  assert.deepEqual(
    value.keys,
    [...keys, ...allowed.filter((key) => value.keys.includes(key))].sort()
  );
  valid(dispatch_sha, sha);
  valid(signing_sha, sha);
  valid(signing_approval, hash);
  valid(signing_claim, /^[a-z0-9-]{8,64}$/u);
  assert.deepEqual(value, {
    ...common,
    ...(request.checked_run && { checked_run: request.checked_run }),
    keys: value.keys,
    previous_version: PREVIOUS_VERSION,
    source_completed_at,
    dispatch_sha,
    signing_sha,
    signing_claim,
    signing_approval,
    licence,
  });
  const {
    run_id,
    receipt_sha256,
    dmg_sha256,
    zip_sha256,
    signed_engine_sha256,
  } = licence;
  valid(run_id, id);
  assert.equal(run_id, request.run);
  for (const h of [
    receipt_sha256,
    dmg_sha256,
    zip_sha256,
    signed_engine_sha256,
  ])
    valid(h, hash);
  assert.ok(instant(source_completed_at) <= now);
  assert.deepEqual(licence, {
    version: RELEASE.version,
    build: Number(RELEASE.build),
    app_commit: source,
    run_id,
    receipt_sha256,
    dmg_sha256,
    zip_sha256,
    signed_engine_sha256,
    notice_text_sha256: notices,
    source_files: sources,
  });
  return value;
}

export async function checkPublic(path, file, fetcher = fetch) {
  const response = await fetcher(PUBLIC.releases + path, {
    redirect: 'error',
    signal: AbortSignal.timeout(120000),
  });
  assert.equal(response.status, 200);
  const sum = createHash('sha256');
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    assert.ok(size <= file.size);
    sum.update(chunk);
  }
  assert.equal(size, file.size);
  assert.equal(sum.digest('hex'), file.sha256);
}

export async function checkSources(value, fetcher = fetch) {
  assert.deepEqual(value.licence.source_files, sources);
  for (const file of sources)
    await checkPublic(RELEASE.version + '/' + file.name, file, fetcher);
}
export function checkOpened(licence, plan, engineHash, noticeHash) {
  assert.equal(plan.latest.version, licence.version);
  assert.equal(plan.latest.build, licence.build);
  assert.equal(plan.latest.files.image.sha256, licence.dmg_sha256);
  assert.equal(plan.latest.files.zip.sha256, licence.zip_sha256);
  assert.equal(engineHash, licence.signed_engine_sha256);
  assert.equal(noticeHash, licence.notice_text_sha256);
}
