// Which commits Canary really offered, as GitHub recorded it. A signed Canary that
// nobody was offered is not live, so only the step that changes the offer counts.
import assert from 'node:assert/strict';
import { deploymentJobs } from '../desktop-canary/deployment-history.mjs';

const WORKFLOW = '.github/workflows/desktop-nightly-release.yaml';
/** The names of these jobs and steps are the record. Tests compare them. */
export const OFFER = {
  environment: 'desktop-owner-approval',
  job: 'canary-approval',
  step: 'Revalidate the offer and replace only the private feed snapshot',
};
export const WITHDRAWAL = {
  environment: 'desktop-owner-withdraw',
  job: 'canary-withdraw',
  step: 'Withdraw only the approved private feed tip',
};
const SIGNER = 'canary-sign';
const SOURCE = /^Record Canary source ([a-f0-9]{40})$/u;
/** The number of a candidate and the checksum of its payload. */
const PAYLOAD = /^Record line payload (\d{8}) ([a-f0-9]{64})$/u;

/** One who reads the public facts of this repository. Errors name no address. */
export function githubReader(token, send = fetch) {
  return async (path) => {
    const response = await send(
      `https://api.github.com/repos/tutur3u/platform/${path}`,
      {
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${token}`,
        },
        redirect: 'error',
        signal: AbortSignal.timeout(20_000),
      }
    );
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
    return response.json();
  };
}

/** When the step was done, or null. A later failure of the job changes nothing. */
function doneAt(job, { job: name, step }) {
  if (job.name !== name) return null;
  const found = (job.steps ?? []).filter((one) => one.name === step);
  if (found.length !== 1 || found[0].conclusion !== 'success') return null;
  const at = Date.parse(found[0].completed_at);
  assert.ok(Number.isFinite(at), 'A Canary step has no time');
  return at;
}

async function doneIn(read, kind) {
  const done = [];
  for await (const job of deploymentJobs(read, kind.environment)) {
    const at = doneAt(job, kind);
    if (at !== null) done.push({ run: job.run_id, at });
  }
  return done.sort((a, b) => b.at - a.at);
}

async function signedIn(read, id) {
  const run = await read(`actions/runs/${id}`);
  assert.equal(run.path, WORKFLOW, 'Another workflow offered a Canary');
  assert.equal(run.head_branch, 'main');
  const { jobs, total_count: count } = await read(
    `actions/runs/${id}/jobs?per_page=100`
  );
  assert.equal(jobs.length, count, 'Incomplete Canary jobs');
  const [signer, ...others] = jobs.filter(({ name }) => name === SIGNER);
  assert.ok(signer && !others.length, 'Expected one Canary signer');
  assert.equal(signer.conclusion, 'success');
  const named = (pattern) => {
    const found = signer.steps
      .filter(({ conclusion }) => conclusion === 'success')
      .flatMap(({ name }) => [pattern.exec(name) ?? []].filter(([all]) => all));
    assert.ok(found.length <= 1, 'Ambiguous Canary record');
    return found[0];
  };
  const source = named(SOURCE);
  assert.ok(source, 'A Canary without its source');
  const line = named(PAYLOAD);
  return {
    commit: source[1],
    ...(line && { build: line[1], payload: line[2] }),
  };
}

/**
 * What Canary offered lately, the newest first, each one only when it is asked
 * for. `until` is the time of the next offer. A withdrawal takes back the offer
 * before it, and only that one.
 */
export async function* canaryOffers(read) {
  const withdrawals = await doneIn(read, WITHDRAWAL);
  const offers = await doneIn(read, OFFER);
  for (const [index, { run, at }] of offers.entries()) {
    const until = offers[index - 1]?.at ?? null;
    yield {
      run,
      live: at,
      until,
      withdrawn: withdrawals.some(
        (it) => it.at > at && (until === null || it.at < until)
      ),
      ...(await signedIn(read, run)),
    };
  }
}

/** Canary had it for so long, and nobody took it back. */
export const wasLiveFor = ({ live, until, withdrawn }, time, now) =>
  !withdrawn && (until ?? now) - live >= time;
