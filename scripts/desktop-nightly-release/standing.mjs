// The second way in beside an approval file: standing.json on main lets a build
// be signed that proves everything itself. It ends after two weeks at the latest.
// The signer calls this in every job again and trusts no answer of another job.
import assert from 'node:assert/strict';
import { greenSource } from '../desktop-canary/ci-green.mjs';
import { canaryOffers, wasLiveFor } from '../desktop-line/canary.mjs';
import { IDENTIFIER, timeOf } from './contract.mjs';
import { requireMarks } from './marks.mjs';

export const STANDING = 'scripts/desktop-nightly-release/standing.json';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const LONGEST = 14 * DAY;
/** A build first shows itself to the people who have Canary. */
export const IN_CANARY = 6 * HOUR;
export const TRIES_A_DAY = 3;
const REGISTER = 'Findings register';

/** Whether builds may be signed without a file of their own right now. */
export function assertStanding(text, now = Date.now()) {
  const { enabled, valid_from: from, until, ...rest } = JSON.parse(text);
  assert.deepEqual(rest, {
    schema: 1,
    kind: 'nightly-standing',
    app: IDENTIFIER,
    architecture: 'arm64',
  });
  assert.equal(enabled, true, 'No build is signed without a file of its own');
  const [start, end] = [from, until].map(timeOf);
  assert.ok(start < end && end - start <= LONGEST, 'It holds for too long');
  assert.ok(start <= now && now < end, 'The rule does not hold now');
}

/** One signed build a day, and no more than three tries. */
function assertDay(build, runs) {
  const today = runs.filter(
    (run) => run.number.slice(0, 6) === build.slice(0, 6)
  );
  assert.ok(!today.some(({ signed }) => signed), 'Already signed today');
  assert.ok(today.length < TRIES_A_DAY, 'Too many tries today');
}

/** The offer that people have now. The new build has to be newer than any. */
function offerBefore({ source, build }, { releases, blocked }, runs) {
  const numbers = [...releases.map((offer) => offer.build), ...blocked];
  assert.ok(
    numbers.every((number) => number < Number(build)),
    'Build number already used, or lower'
  );
  const isBad = (run) => blocked.includes(Number(run.number));
  const bad = [
    ...releases.filter(({ withdrawn }) => withdrawn),
    ...runs.filter(isBad),
  ];
  assert.ok(
    !bad.some((build) => build.source === source),
    'This commit was taken back'
  );
  const before = releases.find(({ withdrawn }) => !withdrawn);
  assert.ok(before, 'No Nightly is offered, so the next one goes by hand');
  return { before, newest: releases[0] };
}

async function assertCanary(read, source, now) {
  for await (const offer of canaryOffers(read)) {
    if (offer.commit !== source) continue;
    assert.ok(!offer.withdrawn, 'Canary took this commit back');
    if (wasLiveFor(offer, IN_CANARY, now)) return;
  }
  throw new Error('Canary did not have this commit for long enough');
}

/** The last daily look at known security findings. An open high one is red. */
async function assertRegister(read, now) {
  const { workflow_runs: runs } = await read(
    'actions/workflows/security-checks.yaml/runs?branch=main&event=schedule&per_page=1'
  );
  const [run] = runs;
  assert.equal(run?.path, '.github/workflows/security-checks.yaml');
  assert.equal(run.head_branch, 'main');
  assert.equal(run.event, 'schedule');
  const age = now - Date.parse(run.created_at);
  assert.ok(age >= 0 && age <= 30 * HOUR, 'The security findings are old');
  const { jobs, total_count: count } = await read(
    `actions/runs/${run.id}/jobs?per_page=100`
  );
  assert.equal(jobs.length, count, 'Incomplete security checks');
  const found = jobs.filter(({ name }) => name === REGISTER);
  assert.equal(found.length, 1, 'No look at the security findings');
  assert.equal(found[0].conclusion, 'success', 'Open security findings');
}

/**
 * Everything that two readers of an approval file would have looked at. Any
 * answer that is missing or unclear ends it.
 */
export async function proveStanding(
  { request, dispatch, runs, offers },
  { read, changesSince, mark, now = Date.now() }
) {
  const { source, build } = request;
  assert.ok(offers, 'Unknown which Nightlies were offered');
  assertDay(build, runs);
  const { before, newest } = offerBefore(request, offers, runs);
  await assertCanary(read, source, now);
  assert.equal(await greenSource(read, source, true), source);
  await assertRegister(read, now);
  const changes = changesSince(before, { source, dispatch });
  // One that was taken back has to be older too.
  if (newest !== before) changesSince(newest, { source, dispatch });
  await requireMarks(changes, mark, now);
}
