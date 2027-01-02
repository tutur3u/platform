// Usage: signed-run.mjs, with SIGNING_RUN, HOTFIX, CLOCK and GH_TOKEN, in a run on main.
// Which build a finished signing run has made, and the checksums of its files. It
// reads them from that run alone, so nobody types or passes them on, and it asks
// again whether this build may still go out.
import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { canaryOffers, githubReader } from '../desktop-line/canary.mjs';
import { ACTOR, REPOSITORY, versionOf, WORKFLOW } from './contract.mjs';

const TITLE = /^nightly-sign (\d{8}) ([a-f0-9]{40})$/u;
const FILES =
  /^Record Nightly files ([a-f0-9]{64}) ([a-f0-9]{64}) ([a-f0-9]{64})$/u;
/** The names of the two jobs are the record. A test compares them. */
export const JOBS = {
  sign: 'Sign and notarize Nightly',
  verify: 'Read back the sealed Nightly',
};
const STOP = 'contents/scripts/desktop-nightly-release/stop.json?ref=main';
/** GitHub deletes the signed app after a day. */
const LONGEST = 24 * 3_600_000;

async function assertNotStopped(read) {
  const file = await read(STOP);
  assert.equal(file.encoding, 'base64', 'The stop switch is not readable');
  const text = Buffer.from(file.content, 'base64').toString('utf8');
  assert.deepEqual(JSON.parse(text), { stop: false }, 'Nightly is stopped');
}

/** A hotfix names the commit that was signed, and the clock never offers one. */
export function assertWay({ hotfix, clock }, source) {
  assert.ok(['true', 'false'].includes(clock), 'Unknown who started this');
  assert.equal(typeof hotfix, 'string');
  if (!hotfix) return;
  assert.equal(clock, 'false', 'The clock offers no hotfix');
  assert.equal(hotfix, source, 'The hotfix is another commit');
}

export async function signedRun(id, read, now = Date.now()) {
  assert.match(id ?? '', /^[1-9]\d{0,19}$/u, 'No number of a run');
  const run = await read(`actions/runs/${id}`);
  assert.equal(String(run.id), id);
  assert.equal(run.path, `.github/workflows/${WORKFLOW}`, 'Another workflow');
  assert.equal(run.repository.full_name, REPOSITORY);
  assert.equal(run.head_repository.full_name, REPOSITORY);
  assert.equal(run.head_branch, 'main');
  assert.equal(run.event, 'workflow_dispatch');
  assert.equal(run.actor.login, ACTOR);
  assert.equal(run.triggering_actor.login, ACTOR);
  assert.equal(run.run_attempt, 1, 'Only the first try can sign');
  assert.equal(run.conclusion, 'success', 'The app was not signed');
  const age = now - Date.parse(run.created_at);
  assert.ok(age >= 0 && age < LONGEST, 'The signed app is too old');
  const [, build, source] = TITLE.exec(run.display_title) ?? [];
  assert.ok(build, 'Unknown which build was signed');

  const { jobs, total_count: count } = await read(
    `actions/runs/${id}/attempts/1/jobs?per_page=100`
  );
  assert.equal(jobs.length, count, 'The jobs are incomplete');
  const [, verify] = [JOBS.sign, JOBS.verify].map((name) => {
    const [job, ...more] = jobs.filter((one) => one.name === name);
    assert.ok(job && !more.length, `Not one job: ${name}`);
    assert.equal(job.conclusion, 'success', `Not green: ${name}`);
    return job;
  });
  const [files, ...others] = verify.steps.flatMap(({ name, conclusion }) => {
    const found = FILES.exec(name);
    return found && conclusion === 'success' ? [found] : [];
  });
  assert.ok(files && !others.length, 'Unknown which files were signed');

  for await (const offer of canaryOffers(read))
    assert.ok(
      offer.commit !== source || !offer.withdrawn,
      'Canary took this commit back'
    );
  await assertNotStopped(read);
  const [, zip, dmg, cipher] = files;
  return { build, version: versionOf({ build }), source, zip, dmg, cipher };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { SIGNING_RUN, HOTFIX, CLOCK, GH_TOKEN, GITHUB_OUTPUT } = process.env;
  const made = await signedRun(SIGNING_RUN, githubReader(GH_TOKEN));
  assertWay({ hotfix: HOTFIX, clock: CLOCK }, made.source);
  const lines = Object.entries(made).map(([name, value]) => `${name}=${value}`);
  appendFileSync(GITHUB_OUTPUT, `${lines.join('\n')}\n`);
  console.log(lines.join('\n'));
}
