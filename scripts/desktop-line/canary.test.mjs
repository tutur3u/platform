import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { canaryOffers, OFFER, wasLiveFor, WITHDRAWAL } from './canary.mjs';
import { canaryOnGitHub } from './canary.fixture.mjs';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const at = (hour) => `2027-01-02T0${hour}:00:00.000Z`;
const time = (hour) => Date.parse(at(hour));
const done = (hour) => ({ done: true, at: at(hour) });

test('only an offer that was made is live, with its own source', async () => {
  const payload = 'd'.repeat(64);
  const read = canaryOnGitHub([
    { id: 4, source: B, offered: { done: false, at: at(4) } },
    { id: 3, source: B },
    {
      id: 2,
      source: A,
      offered: done(2),
      steps: [`Record line payload 27010201 ${payload}`],
    },
  ]);
  assert.deepEqual(await Array.fromAsync(canaryOffers(read)), [
    {
      run: 2,
      live: time(2),
      until: null,
      withdrawn: false,
      commit: A,
      build: '27010201',
      payload,
    },
  ]);
});

test('a withdrawal takes back the offer before it alone', async () => {
  const offers = await Array.fromAsync(
    canaryOffers(
      canaryOnGitHub([
        { id: 4, source: B, offered: done(4) },
        { id: 3, withdrawn: done(3) },
        { id: 2, source: A, offered: done(2) },
        { id: 1, source: A, offered: done(1) },
      ])
    )
  );
  assert.deepEqual(
    offers.map(({ run, withdrawn }) => [run, withdrawn]),
    [
      [4, false],
      [2, true],
      [1, false],
    ]
  );
  assert.deepEqual(
    offers.map(({ until }) => until),
    [null, time(4), time(2)]
  );
});

test('only the time as the newest Canary counts', () => {
  const live = { live: time(1), until: null, withdrawn: false };
  const hours = 3_600_000;
  assert.ok(wasLiveFor(live, 6 * hours, time(7)));
  assert.ok(!wasLiveFor(live, 6 * hours, time(7) - 1));
  assert.ok(!wasLiveFor({ ...live, until: time(3) }, 6 * hours, time(9)));
  assert.ok(!wasLiveFor({ ...live, withdrawn: true }, 6 * hours, time(9)));
});

test('the workflow of Canary has these environments, jobs and steps', () => {
  const text = readFileSync(
    new URL(
      '../../.github/workflows/desktop-nightly-release.yaml',
      import.meta.url
    ),
    'utf8'
  );
  for (const { environment, job, step } of [OFFER, WITHDRAWAL]) {
    const block = text.split(`\n  ${job}:\n`)[1]?.split(/\n {2}\w/u)[0];
    assert.ok(block?.includes(`\n    environment: ${environment}\n`), job);
    assert.ok(block.includes(`- name: ${step}\n`), step);
    assert.ok(!/^ {4}name:/mu.test(block), 'GitHub lists it by another name');
  }
  assert.ok(text.includes('- name: Record Canary source ${{'));
});
