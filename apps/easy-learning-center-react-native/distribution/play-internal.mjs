// Sends the checked EASY Android bundle to Google Play internal testing.
//
//   play-internal.mjs plan                  Is there anything new to deliver?
//   play-internal.mjs current               Is it still new after the checks?
//   play-internal.mjs deliver <checked aab> Send it
//
// The app and the track are fixed here and in play-beta.mjs. No input or
// variable can name another destination.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  EASY_APP_ID,
  internalHasBuild,
  uploadInternal,
} from '../../../scripts/mobile-deployment/play-beta.mjs';
import { json } from '../../../scripts/mobile-deployment/verify-store.mjs';
import { steadyApi } from './steady.mjs';
import { inputsChanged, lockReader } from './train.mjs';

const REPOSITORY = 'tutur3u/platform';
const WORKFLOW = 'easy-android-internal.yaml';
const RECORD = 'Record the delivery';
const SHA = /^[0-9a-f]{40}$/u;
// Version codes 1 to 99 belong to bundles that a person uploaded.
const FIRST = 100;

const PROVIDER =
  'iam.googleapis.com/projects/21140998358/locations/global/workloadIdentityPools/github/providers/easy-android';
const ACCOUNT = 'easy-beta-publisher@tuturuuu-mobile.iam.gserviceaccount.com';

const NOTES =
  'Bản thử nghiệm nội bộ mới. Vui lòng kiểm tra đăng nhập, ngôn ngữ và học phí.\n';

/** One run keeps one number, also when it is run again. */
export function buildNumber(run) {
  assert.match(run ?? '', /^[1-9]\d{0,6}$/u, 'Missing run number');
  return String(FIRST + Number(run));
}

export function requireMainRun(env) {
  assert.equal(env.GITHUB_REPOSITORY, REPOSITORY);
  assert.ok(['push', 'workflow_dispatch'].includes(env.GITHUB_EVENT_NAME));
  assert.equal(env.GITHUB_REF, 'refs/heads/main');
  assert.equal(
    env.GITHUB_WORKFLOW_REF,
    `${REPOSITORY}/.github/workflows/${WORKFLOW}@refs/heads/main`
  );
  assert.match(env.GITHUB_SHA ?? '', SHA);
}

/** The commit of the newest run on main that recorded a delivery, or null. */
export function lastDelivery(get) {
  const { workflow_runs: runs } = get(
    `actions/workflows/${WORKFLOW}/runs?branch=main&status=success&per_page=50`
  );
  assert.ok(Array.isArray(runs), 'Cannot read earlier runs');
  for (const run of runs) {
    assert.equal(run.head_branch, 'main');
    assert.equal(run.head_repository?.full_name, REPOSITORY);
    assert.equal(run.path, `.github/workflows/${WORKFLOW}`);
    assert.match(run.head_sha, SHA);
    const { jobs, total_count: count } = get(
      `actions/runs/${run.id}/jobs?per_page=100`
    );
    assert.equal(jobs?.length, count, 'Incomplete job list');
    if (
      jobs.some(
        ({ name, conclusion }) => name === RECORD && conclusion === 'success'
      )
    )
      return run.head_sha;
  }
  return null;
}

/** An access token for the EASY app that ends after half an hour. */
export async function connect(env, request = json) {
  const url = new URL(env.ACTIONS_ID_TOKEN_REQUEST_URL);
  assert.equal(url.protocol, 'https:');
  url.searchParams.set('audience', `https://${PROVIDER}`);
  const { value } = await request(url.href, {
    headers: { Authorization: `Bearer ${env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}` },
  });
  const post = (target, body, headers) =>
    request(target, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  const { access_token: exchanged } = await post(
    'https://sts.googleapis.com/v1/token',
    {
      audience: `//${PROVIDER}`,
      grantType: 'urn:ietf:params:oauth:grant-type:token-exchange',
      requestedTokenType: 'urn:ietf:params:oauth:token-type:access_token',
      scope: 'https://www.googleapis.com/auth/cloud-platform',
      subjectToken: value,
      subjectTokenType: 'urn:ietf:params:oauth:token-type:jwt',
    }
  );
  const { accessToken } = await post(
    `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${ACCOUNT}:generateAccessToken`,
    {
      lifetime: '1800s',
      scope: ['https://www.googleapis.com/auth/androidpublisher'],
    },
    { Authorization: `Bearer ${exchanged}` }
  );
  assert.ok(accessToken, 'Google returned no access token');
  return accessToken;
}

class Superseded extends Error {}

/** Returns `delivered`, or `superseded` when main holds a newer EASY app. */
export async function deliver(
  env,
  file,
  { changed, open = connect, has = internalHasBuild, upload = uploadInternal }
) {
  requireMainRun(env);
  assert.equal(env.RUNNER_ENVIRONMENT, 'github-hosted');
  assert.equal(env.EASY_ANDROID_DELIVERY, 'on', 'The delivery is switched off');
  assert.equal(env.EASY_ANDROID_SAMPLE, 'false', 'This is the sample app');
  assert.equal(
    env.EASY_STAFF_SAMPLE ?? 'false',
    'false',
    'This is the staff app'
  );
  const number = buildNumber(env.GITHUB_RUN_NUMBER);
  assert.equal(env.BUILD_NUMBER, number);
  assert.match(env.EASY_CHECKED_SHA256 ?? '', /^[0-9a-f]{64}$/u);
  assert.equal(
    createHash('sha256').update(readFileSync(file)).digest('hex'),
    env.EASY_CHECKED_SHA256,
    'This is not the file that was checked'
  );
  // Runs again right before the release becomes visible to the testers.
  const recheck = () => {
    if (changed()) throw new Superseded();
  };
  const token = await open(env);
  const notes = mkdtempSync(join(tmpdir(), 'easy-notes-'));
  try {
    recheck();
    if (await has(number, EASY_APP_ID, token)) return 'delivered';
    writeFileSync(join(notes, 'whatsnew-vi'), NOTES);
    await upload(number, file, notes, EASY_APP_ID, recheck, token);
    return 'delivered';
  } catch (error) {
    if (error instanceof Superseded) return 'superseded';
    throw error;
  } finally {
    rmSync(notes, { recursive: true, force: true });
  }
}

/**
 * What to do with the commit of this run: `deliver` it, or nothing because it
 * holds the `same` app as the last delivery or because main has a `newer` one.
 */
export function decide(source, { last, main, changed }) {
  if (last && !changed(last, source)) return 'same';
  return changed(source, main) ? 'newer' : 'deliver';
}

const api = (path) => steadyApi(['api', `repos/${REPOSITORY}/${path}`]);

const NEWER = 'main holds a newer EASY app. Its own run delivers it.';

// Shown on the page of the run, which is green when nothing was delivered.
function nothing(text, level = 'notice') {
  console.log(`::${level} title=Nothing delivered::${text}`);
  const { GITHUB_STEP_SUMMARY: summary } = process.env;
  if (summary) appendFileSync(summary, `**Nothing delivered.** ${text}\n`);
}

async function main([mode, file]) {
  const { env } = process;
  requireMainRun(env);
  const source = execFileSync('git', ['rev-parse', 'HEAD'], {
    encoding: 'utf8',
  }).trim();
  assert.equal(source, env.GITHUB_SHA);
  const readLock = await lockReader(source);
  const output = (line) => appendFileSync(env.GITHUB_OUTPUT, line + '\n');
  const changed = (base, tip) =>
    inputsChanged(base, tip, readLock, api, steadyApi);
  const head = () => {
    const ref = api('git/ref/heads/main');
    assert.equal(ref.ref, 'refs/heads/main');
    return ref.object.sha;
  };
  if (mode === 'plan') {
    const last = lastDelivery(api);
    const answer = decide(source, { last, main: head(), changed });
    if (answer === 'same') nothing(`EASY is the same as at ${last}.`);
    else if (answer === 'newer') nothing(NEWER);
    else output(`number=${buildNumber(env.GITHUB_RUN_NUMBER)}`);
    return;
  }
  if (mode === 'current') {
    if (!env.ADMITTED_MAIN_HEAD)
      nothing(
        'The checks on main took longer than this run waits. The next change ' +
          'delivers this one too, and so does Run workflow once they passed.',
        'warning'
      );
    else if (changed(source, head())) nothing(NEWER);
    else output('current=true');
    return;
  }
  assert.equal(mode, 'deliver');
  const result = await deliver(env, file, {
    changed: () => changed(source, head()),
  });
  output(`result=${result}`);
  if (result === 'delivered')
    console.log(
      `EASY Android ${env.BUILD_NUMBER} is with the internal testers.`
    );
  else nothing(NEWER);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await main(process.argv.slice(2));
}
