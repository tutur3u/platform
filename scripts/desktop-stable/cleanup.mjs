// Usage: cleanup.mjs, with ARTIFACT_IDS and JOB_RESULTS as JSON, or
// `GITHUB_RUN_ID=RUN cleanup.mjs kept` by a person, for a run without a receipt.
// Deletes the private files of this run and looks at each of them again. With a
// receipt the release stays and the successor goes. When both were signed and
// only a check failed, both stay locked, so that the checks can be repeated
// without another signing. `kept` deletes these within two days, and at once
// when the app is at fault, the approval was taken back or a new signing is due.
// Otherwise no app stays. It runs from the commit that started the run, may run again after a
// failure and works after every limit, but a late end is red.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  requestFrom,
  LISTS,
  OLDER,
  PUBLIC,
  RELEASE,
  SUCCESSOR,
} from './contract.mjs';

import { assertApproval } from './one-off.mjs';
export function assertCleanupTime(env, now = Date.now()) {
  const request = requestFrom({ ...env, RELEASE_PART: 'release' });
  assertApproval(env.RELEASE_ONE_OFF, request, 'close', now);
}

const REPOSITORY = 'tutur3u/platform';
const WORKFLOW = '.github/workflows/desktop-stable-one-off.yaml';
/** The last step of each job that tries the signed files. */
const END = 'The checks ended in time';
const FILES = ['Tuturuuu-macos-arm64.zip', 'Tuturuuu-macos-arm64.dmg'];
const NUMBER = /^[1-9]\d*$/u;
const TRIES = 6;
const PAUSE_MS = 10_000;

/** Every file that a run may have, and the job that makes it. */
export function filesOf(run) {
  const parts = ['release', 'successor'];
  return {
    ...Object.fromEntries(
      parts.flatMap((part) => [
        [`stable-unsigned-${part}-${run}`, 'build'],
        [`stable-candidate-${part}-${run}`, 'sign'],
      ])
    ),
    ...Object.fromEntries(
      [...Object.keys(OLDER), RELEASE.version].map((from) => [
        `stable-pictures-${from}-${run}`,
        'upgrade',
      ])
    ),
    ...Object.fromEntries(
      ['draft', 'answer', 'clean'].map((one) => [
        `stable-pictures-idle-${one}-${run}`,
        'idle',
      ])
    ),
    [`stable-receipt-${run}`]: 'receipt',
  };
}

/** What a failed check leaves. Somebody who cancels a run wants it all gone. */
export const keptOf = (run, results) =>
  results.receipt !== 'success' &&
  results.sign === 'success' &&
  results.permit === 'success' &&
  !Object.values(results).includes('cancelled')
    ? [`stable-candidate-release-${run}`, `stable-candidate-successor-${run}`]
    : [];

/** What may not stay. Pictures are locked and show made-up entries only. */
export function doomedOf(run, results) {
  const always = [
    `stable-unsigned-release-${run}`,
    `stable-unsigned-successor-${run}`,
    `stable-candidate-successor-${run}`,
  ];
  if (results.receipt === 'success') return always;
  const kept = keptOf(run, results);
  return [
    ...always,
    `stable-candidate-release-${run}`,
    `stable-receipt-${run}`,
  ].filter((name) => !kept.includes(name));
}

/**
 * GitHub can also call a job cancelled whose steps all passed, when its Mac was
 * silent for too long. Nobody stopped such a run, so it counts as failed: there
 * is no receipt, and the signed files stay for another check.
 */
export async function withoutLost(run, results, send) {
  const isCancelled = ([, result]) => result === 'cancelled';
  const cancelled = Object.entries(results).filter(isCancelled);
  if (!cancelled.length) return results;
  if (!cancelled.every(([name]) => ['upgrade', 'idle'].includes(name)))
    return results;
  assert.match(run ?? '', NUMBER, 'The run has no number');
  const { status, value } = await send(
    'GET',
    `actions/runs/${run}/jobs?filter=latest&per_page=100`
  );
  // Without the whole list, it counts as stopped by somebody.
  if (status !== 200 || !Array.isArray(value?.jobs)) return results;
  if (value.jobs.length !== value.total_count) return results;
  const jobs = value.jobs.filter((job) => job.conclusion === 'cancelled');
  const isWhole = ({ steps }) =>
    Array.isArray(steps) &&
    steps.some((one) => one.name === END && one.conclusion === 'success') &&
    steps.every((one) => ['success', 'skipped'].includes(one.conclusion));
  if (jobs.length < cancelled.length || !jobs.every(isWhole)) return results;
  return Object.fromEntries(
    Object.entries(results).map(([name, result]) => [
      name,
      result === 'cancelled' ? 'failure' : result,
    ])
  );
}

/** The complete list, or an error. */
async function listAll(run, send) {
  const all = [];
  for (let page = 1; page <= 10; page += 1) {
    const { status, value } = await send(
      'GET',
      `actions/runs/${run}/artifacts?per_page=100&page=${page}`
    );
    assert.equal(status, 200, 'The files could not be listed');
    assert.ok(Array.isArray(value?.artifacts), 'The list is incomplete');
    all.push(...value.artifacts);
    if (all.length >= value.total_count) {
      assert.equal(all.length, value.total_count, 'The list is incomplete');
      return all;
    }
    assert.ok(value.artifacts.length, 'The list is incomplete');
  }
  throw new Error('The list is too long');
}

/**
 * `ids` are what the uploads said, by the name of the file. Returns the numbers
 * of everything that is gone, or throws with all that is wrong.
 */
export async function forget(
  { run, attempt = '1', results, ids },
  { send, pause = sleep }
) {
  assert.match(run ?? '', NUMBER, 'The run has no number');
  const files = filesOf(run);
  const doomed = doomedOf(run, results);
  const faults = new Set();
  const seen = new Map();
  for (const name of doomed) {
    const id = String(ids[name] ?? '');
    if (NUMBER.test(id)) seen.set(id, name);
    // A job that passed has named its file, so silence is no proof.
    else if (id || results[files[name]] === 'success')
      faults.add(`${name} has no number`);
  }
  const met = new Set();
  const gone = new Set();
  let clean = 0;
  for (let one = 0; one < TRIES && clean < 2; one += 1) {
    if (one) await pause(PAUSE_MS);
    // Without the list, what we know is deleted all the same, but unproven.
    const list = await listAll(run, send).catch(() => null);
    for (const { id, name } of list ?? []) {
      if (!Object.hasOwn(files, name)) faults.add('An unknown file is there');
      const said = seen.get(String(id));
      if (said && said !== name) {
        // It is not what we looked for, so it is not ours to delete.
        faults.add(`${said} has another name`);
        seen.delete(String(id));
      }
      if (!doomed.includes(name)) continue;
      const wanted = String(ids[name] ?? '');
      if (wanted && wanted !== String(id)) faults.add(`${name} is there twice`);
      seen.set(String(id), name);
      met.add(String(id));
    }
    for (const id of seen.keys()) {
      const path = `actions/artifacts/${id}`;
      // Another try may have deleted it, so only the look after that counts.
      const { status } = await send('DELETE', path);
      if (status === 204) met.add(id);
      if ((await send('GET', path)).status === 404) gone.add(id);
      else gone.delete(id);
    }
    const isListed = !list || list.some(({ name }) => doomed.includes(name));
    clean =
      !isListed && [...seen.keys()].every((id) => gone.has(id)) ? clean + 1 : 0;
  }
  if (clean < 2) faults.add('A private file may still be there');
  // On a later attempt the first one may have deleted it.
  if (attempt === '1')
    for (const [id, name] of seen)
      if (!met.has(id)) faults.add(`${name} was never there`);
  if (faults.size) throw new Error([...faults].join('; '));
  return [...seen].map(([id, name]) => ({ id, name }));
}

/** Deletes also what a failed check left. A run with a receipt is refused. */
export async function forgetKept(run, { send, pause }) {
  assert.match(run ?? '', NUMBER, 'The run has no number');
  const { status, value } = await send('GET', `actions/runs/${run}`);
  assert.equal(status, 200, 'The run could not be read');
  assert.equal(value.path, WORKFLOW, 'This is a run of something else');
  assert.equal(value.status, 'completed', 'The run has not ended');
  assert.notEqual(value.conclusion, 'success', 'This run has a receipt');
  const given = { run, attempt: 'by hand', results: {}, ids: {} };
  return forget(given, { send, pause });
}

/** Nobody can load the private version from the website or hear of it there. */
export async function assertNotPublic(ask) {
  for (const file of FILES) {
    const { status } = await ask(
      `${PUBLIC.releases}${SUCCESSOR.version}/${file}`
    );
    assert.equal(status, 404, 'The website has the private version');
  }
  for (const list of Object.values(LISTS)) {
    const { status, text } = await ask(`${PUBLIC.releases}${list}`);
    assert.ok([200, 404].includes(status), 'The website gave no answer');
    assert.ok(
      status === 404 || !text.includes(SUCCESSOR.version),
      'The website names the private version'
    );
  }
}

async function send(method, path) {
  try {
    const response = await fetch(
      `https://api.github.com/repos/${REPOSITORY}/${path}`,
      {
        method,
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${process.env.GH_TOKEN}`,
          'cache-control': 'no-cache',
        },
        redirect: 'error',
        signal: AbortSignal.timeout(20_000),
      }
    );
    const value = await response.json().catch(() => null);
    return { status: response.status, value };
  } catch {
    return { status: 0, value: null };
  }
}
async function ask(url) {
  const response = await fetch(url, {
    cache: 'no-store',
    redirect: 'manual',
    signal: AbortSignal.timeout(20_000),
  });
  const isList = url.endsWith('.json');
  if (!isList) await response.body?.cancel();
  return { status: response.status, text: isList ? await response.text() : '' };
}

async function byHand() {
  const deleted = await forgetKept(process.env.GITHUB_RUN_ID, { send });
  for (const { id, name } of deleted) console.log(`Gone: ${name} (${id})`);
  console.log('PASS cleanup of the kept files');
}

async function afterRun() {
  const { ARTIFACT_IDS, GITHUB_RUN_ATTEMPT, GITHUB_RUN_ID, JOB_RESULTS } =
    process.env;
  const results = await withoutLost(
    GITHUB_RUN_ID,
    JSON.parse(JOB_RESULTS),
    send
  );
  const deleted = await forget(
    {
      run: GITHUB_RUN_ID,
      attempt: GITHUB_RUN_ATTEMPT,
      results,
      ids: JSON.parse(ARTIFACT_IDS),
    },
    { send }
  );
  for (const { id, name } of deleted) console.log(`Gone: ${name} (${id})`);
  for (const name of keptOf(GITHUB_RUN_ID, results))
    console.log(`Kept without a receipt, not for publishing: ${name}`);
  await assertNotPublic(ask);
  console.log(`The website does not have ${SUCCESSOR.version}`);
  // Even a missing or expired approval must not prevent deletion.
  assertCleanupTime(process.env);
  console.log('PASS cleanup');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [mode, ...rest] = process.argv.slice(2);
  assert.ok([undefined, 'kept'].includes(mode) && !rest.length, 'Unknown word');
  await (mode ? byHand() : afterRun());
}
