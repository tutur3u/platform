import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { shouldBuild } from './ci-main.mjs';
import { readTip } from './ci-snapshot.mjs';
import { at, NOW, world } from './feed-fixture.mjs';
import {
  mayRun,
  PATIENCE,
  REOPENING,
  reopen,
  takeBack,
  WITHDRAWAL,
} from './taken-back.mjs';

const shut = (w, options = {}) =>
  takeBack(w.store('withdraw', options.send), {
    run: '900',
    read: w.github,
    now: () => NOW,
    pause: async () => {},
    ...options,
  });
const open = (w, options = {}) =>
  reopen(w.store('reopen'), {
    withdrawal: '900',
    run: '901',
    read: w.github,
    ...options,
  });
const assertShut = (w) => assert.deepEqual(w.files(), ['withdrawn']);
/** An offer of build 60 from commit 9, as everybody could get it. */
async function offered(t) {
  const w = world(t);
  await w.release(60, 9, { first: true });
  assert.ok(w.files().includes('offer.json'));
  return w;
}

test('a withdrawal takes back the offer and everything that it holds', async (t) => {
  const w = await offered(t);
  const { tip } = await shut(w);
  assert.equal(w.tip(), tip);
  assertShut(w);
  assert.deepEqual(w.read('withdrawn'), {
    v: 1,
    main: at(10),
    build: 71,
    run: '900',
    at: new Date(NOW).toISOString(),
  });
  assert.deepEqual(w.refs(), ['refs/heads/main']);
});

test('a withdrawal wins at each moment of a running release', async (t) => {
  for (const moment of ['between', 'last']) {
    const w = await offered(t);
    let tip;
    await assert.rejects(
      w.release(61, 10, {
        [moment]: async () => {
          ({ tip } = await shut(w));
        },
      }),
      moment
    );
    assert.equal(w.tip(), tip, moment);
    assertShut(w);
  }
  // It comes before the release looks at the feed for the first time.
  const w = await offered(t);
  await shut(w);
  await assert.rejects(w.release(61, 10));
  assertShut(w);
  // And against the very first offer of an empty feed.
  const empty = world(t);
  await assert.rejects(
    empty.release(61, 10, { first: true, last: () => shut(empty) })
  );
  assertShut(empty);
});

test('a release that gets in between is taken back too', async (t) => {
  const w = await offered(t);
  let number = 60;
  await shut(w, {
    read: async (asked) => {
      // The withdrawal has read the feed and has not replaced it yet.
      if (asked === 'branches/main' && number < 62) {
        number += 1;
        await w.release(number, number - 51);
      }
      return w.github(asked);
    },
  });
  assert.equal(number, 62);
  assertShut(w);
});

test('two withdrawals at once both end well, and so does one after another', async (t) => {
  const w = await offered(t);
  let second;
  const first = await shut(w, {
    read: async (asked) => {
      second ??= await shut(w, { run: '800' });
      return w.github(asked);
    },
  });
  assert.ok(second.tip);
  assert.equal(w.tip(), first.tip);
  assertShut(w);
  w.main = 12;
  await shut(w, { run: '902' });
  assert.equal(w.read('withdrawn').main, at(12));
  assertShut(w);
});

test('only the feed itself decides whether it is taken back', async (t) => {
  // The push worked and its answer got lost.
  const w = await offered(t);
  await shut(w, {
    send: (dir, config, key, args) => {
      const answer = w.send(dir, config, key, args);
      if (args[0] === 'push') throw new Error('lost');
      return answer;
    },
  });
  assertShut(w);
  const broken = {
    'every push fails': (args) => args[0] === 'push',
    'nothing can be read': (args) => args[0] === 'ls-remote',
  };
  for (const [name, fails] of Object.entries(broken)) {
    const w = await offered(t);
    const send = (dir, config, key, args) => {
      if (args[1] !== '--get-url' && fails(args)) throw new Error(name);
      return w.send(dir, config, key, args);
    };
    await assert.rejects(shut(w, { send }), /^Error: NOT TAKEN BACK/u, name);
  }
  // The push says yes, but the feed still shows the offer.
  const same = await offered(t);
  const send = (dir, config, key, args) =>
    args[0] === 'push' ? '' : same.send(dir, config, key, args);
  await assert.rejects(shut(same, { send }), /NOT TAKEN BACK/u);
  let time = NOW;
  const slow = () => (time += PATIENCE.within);
  await assert.rejects(shut(same, { now: slow }), /NOT TAKEN BACK/u);
});

test('GitHub’s silence never holds up a withdrawal, only the reopening', async (t) => {
  const w = await offered(t);
  await shut(w, { read: async () => Promise.reject(new Error('down')) });
  assertShut(w);
  w.main = 20;
  await assert.rejects(open(w, { repaired: at(12) }), /Withdraw once more/u);
  w.main = 10;
  await shut(w);
  w.main = 20;
  await open(w, { repaired: at(12) });
});

test('a withdrawal works while there is no list at all', async (t) => {
  const w = world(t);
  await shut(w);
  assertShut(w);
  await assert.rejects(w.release(60, 9, { first: true }));
  assertShut(w);
});

test('another branch or tag holds up releases and no withdrawal', async (t) => {
  for (const ref of ['refs/heads/kept', 'refs/tags/kept']) {
    const w = await offered(t);
    w.feed('update-ref', ref, w.tip());
    await assert.rejects(w.release(61, 10), ref);
    await shut(w);
    assertShut(w);
  }
  const tip = 'd'.repeat(40);
  assert.equal(readTip(''), '');
  assert.equal(readTip(tip + '\trefs/heads/main\n'), tip);
  for (const text of [
    tip + '\trefs/heads/other\n',
    tip + '\trefs/heads/main',
    tip + '\trefs/heads/main\n' + tip + '\trefs/heads/main\n',
    'error\n',
  ])
    assert.throws(() => readTip(text));
});

test('nothing is offered until the feed is opened for a newer repair', async (t) => {
  const w = await offered(t);
  await shut(w);
  w.main = 20;
  await assert.rejects(w.release(99, 15));
  const refused = {
    'a commit that was there before': { repaired: at(9) },
    'the newest commit at the withdrawal': { repaired: at(10) },
    'a commit that is not on main': { repaired: at(21) },
    'another withdrawal': { repaired: at(12), withdrawal: '899' },
    'no withdrawal': { repaired: at(12), withdrawal: undefined },
    'no repair': { repaired: '' },
  };
  for (const [name, options] of Object.entries(refused)) {
    await assert.rejects(open(w, options), name);
    assertShut(w);
  }
  const merge = async (asked) => ({
    ...(await w.github(asked)),
    ...(asked.startsWith('commits/') && {
      parents: [{ sha: at(11) }, { sha: at(8) }],
    }),
  });
  await assert.rejects(open(w, { repaired: at(12), read: merge }), /a merge/u);
  assertShut(w);
  await open(w, { repaired: at(12) });
  assert.deepEqual(w.files(), ['reopened']);
  assert.deepEqual(w.refs(), ['refs/heads/main']);
  await assert.rejects(open(w, { repaired: at(12) }), 'open already');
});

test('a feed that is open, empty or shut in an older way is never opened', async (t) => {
  const w = await offered(t);
  await assert.rejects(open(w, { repaired: at(10) }));
  assert.ok(w.files().includes('offer.json'));
  await assert.rejects(open(world(t), { repaired: at(10) }));
  const old = await offered(t);
  const store = old.store('publish');
  store.add('withdrawn', Buffer.from('disabled\n'));
  store.replace(store.commit(), store.head);
  old.main = 20;
  await assert.rejects(open(old, { repaired: at(12) }), /incomplete/u);
  await assert.rejects(old.release(99, 15));
});

test('a mark shuts the feed also beside a complete offer', async (t) => {
  const w = await offered(t);
  const store = w.store('publish');
  for (const file of w.files()) store.add(file, store.read(file, 1 << 20));
  const mark = { v: 1, main: at(10), build: 71, run: '900' };
  store.add('withdrawn', Buffer.from(JSON.stringify(mark)));
  store.replace(store.commit(), store.head);
  w.main = 20;
  let checked = false;
  const between = () => (checked = true);
  await assert.rejects(w.release(99, 15, { between }));
  assert.equal(checked, false, 'stopped before signing');
  await assert.rejects(open(w, { repaired: at(12) }));
  assert.ok(w.files().includes('withdrawn'));
});

test('what was taken back never returns, also not under a higher number', async (t) => {
  const w = await offered(t);
  await shut(w);
  w.main = 20;
  await open(w, { repaired: at(12) });
  const before = w.tip();
  // The same commit, one that was being built, and the last one without the repair.
  for (const source of [9, 10, 11])
    await assert.rejects(w.release(99, source), 'commit ' + source);
  // A run that existed then had a number up to 71.
  for (const number of [60, 61, 71])
    await assert.rejects(w.release(number, 13), 'number ' + number);
  assert.equal(w.tip(), before);
  await w.release(72, 12);
  assert.equal(w.read('offer.json').source, at(12));
  assert.ok(!w.files().some((file) => file.startsWith('previous/')));
  for (const source of [9, 10, 11, 12])
    await assert.rejects(w.release(99, source), 'later ' + source);
  await w.release(73, 13);
  assert.ok(w.files().includes('previous/offer.json'));
});

test('a reopening whose answer got lost is judged by the feed', async (t) => {
  const w = await offered(t);
  await shut(w);
  w.main = 20;
  const store = w.store('reopen', (dir, config, key, args) => {
    const answer = w.send(dir, config, key, args);
    if (args[0] === 'push') throw new Error('lost');
    return answer;
  });
  const names = { withdrawal: '900', repaired: at(12), run: '901' };
  await reopen(store, { ...names, read: w.github });
  assert.deepEqual(w.files(), ['reopened']);
});

test('a withdrawal during a reopening wins', async (t) => {
  const w = await offered(t);
  await shut(w);
  w.main = 20;
  const store = w.store('reopen');
  const { tip } = await shut(w, { run: '950' });
  await assert.rejects(
    reopen(store, {
      withdrawal: '900',
      repaired: at(12),
      run: '901',
      read: w.github,
    })
  );
  assert.equal(w.tip(), tip);
  await assert.rejects(open(w, { repaired: at(12) }), /Another withdrawal/u);
});

test('only its own workflow on main may shut or open the feed', () => {
  for (const kind of [WITHDRAWAL, REOPENING]) {
    const env = {
      GITHUB_REPOSITORY: 'tutur3u/platform',
      GITHUB_REF: 'refs/heads/main',
      GITHUB_REF_PROTECTED: 'true',
      GITHUB_RUN_ATTEMPT: '1',
      GITHUB_RUN_ID: '7',
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      GITHUB_JOB: kind.job,
      GITHUB_WORKFLOW_REF: `tutur3u/platform/${kind.workflow}@refs/heads/main`,
    };
    mayRun(env, kind);
    for (const key of Object.keys(env))
      for (const value of [undefined, '', 'other'])
        assert.throws(() => mayRun({ ...env, [key]: value }, kind), key);
    const other = kind === WITHDRAWAL ? REOPENING : WITHDRAWAL;
    assert.throws(() => mayRun(env, other));
  }
});

test('a withdrawal waits for nothing and can’t be skipped in silence', () => {
  const read = (path) =>
    readFileSync(new URL('../../' + path, import.meta.url), 'utf8');
  const withdraw = read(WITHDRAWAL.workflow);
  const job = withdraw.split('\n  canary-withdraw:\n')[1];
  assert.ok(job);
  assert.doesNotMatch(withdraw, /^ *(?:concurrency|if|needs|inputs):/mu);
  assert.doesNotMatch(withdraw, /vars\.|CANARY_APPROVAL|EXPECTED_HEAD/u);
  assert.match(job, /^    environment: desktop-owner-withdraw$/mu);
  // Nightly reads from this name whether a Canary was taken back.
  assert.match(job, /- name: Withdraw only the approved private feed tip\n/u);
  assert.match(job, /taken-back\.mjs withdraw$/mu);
  const limit = Number(job.match(/timeout-minutes: (\d+)/u)[1]) * 60_000;
  assert.ok(limit >= PATIENCE.within + 4 * 60_000);
  const again = read(REOPENING.workflow);
  assert.match(
    again,
    /\n  canary-reopen:\n    environment: desktop-owner-approval\n/u
  );
  assert.match(
    again,
    /^run-name: Reopen Canary for a repair in \$\{\{ inputs\.repaired_in \}\}$/mu
  );
  assert.match(again, /taken-back\.mjs reopen$/mu);
  assert.doesNotMatch(again, /CANARY_APPROVAL_KEY/u);
  const release = read('.github/workflows/desktop-nightly-release.yaml');
  assert.doesNotMatch(release, /withdraw|taken-back\.mjs/iu);
});

test('a reopening ends the search for how an older offer ended', async () => {
  const sha = at(14);
  const env = {
    GITHUB_REPOSITORY: 'tutur3u/platform',
    GITHUB_SHA: sha,
    GITHUB_REF: 'refs/heads/main',
    GITHUB_REF_PROTECTED: 'true',
    GITHUB_RUN_ATTEMPT: '1',
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_RUN_ID: '44',
    CANARY_CLOCK: 'true',
    CANARY_CLOCK_ENABLED: 'true',
    CANARY_OWNER_RECEIVER: 'true',
    CANARY_FEED_REPLACE: 'true',
    CANARY_OWNER_ENABLED: 'true',
  };
  const graph = world({ after: (end) => end() });
  const reopening = (repaired, updated_at) => ({
    path: REOPENING.workflow,
    head_branch: 'main',
    conclusion: 'success',
    display_title: 'Reopen Canary for a repair in ' + repaired,
    updated_at,
  });
  // A release lost against a withdrawal in the middle of its offer.
  const ask = (runs) =>
    shouldBuild(env, async (path) => {
      if (path === 'branches/main')
        return { name: 'main', protected: true, commit: { sha } };
      if (path.includes('/desktop-canary-reopen.yaml/'))
        return { workflow_runs: runs };
      if (path.startsWith('actions/workflows/'))
        return {
          total_count: 2,
          workflow_runs: [
            { id: 44 },
            {
              id: 43,
              head_sha: at(9),
              head_branch: 'main',
              status: 'completed',
            },
          ],
        };
      if (path.startsWith('compare/')) return graph.github(path);
      assert.equal(path, 'actions/runs/43/attempts/1/jobs?per_page=100');
      const job = {
        run_id: 43,
        head_sha: at(9),
        run_attempt: 1,
        status: 'completed',
        completed_at: '2026-01-02T10:00:00Z',
      };
      const offer =
        'Revalidate the offer and replace only the private feed snapshot';
      const seal = 'Verify the signed ZIP and encrypt for one device';
      return {
        total_count: 2,
        jobs: [
          {
            ...job,
            name: 'canary-sign',
            conclusion: 'success',
            steps: [{ name: seal, conclusion: 'success' }],
          },
          {
            ...job,
            name: 'canary-approval',
            conclusion: 'failure',
            steps: [{ name: offer, conclusion: 'failure' }],
          },
        ],
      };
    });
  const later = '2026-01-02T11:00:00Z';
  await assert.rejects(ask([]), /Reconcile uncertain/u);
  await assert.rejects(
    ask([reopening(at(12), '2026-01-02T09:00:00Z')]),
    /Reconcile uncertain/u
  );
  assert.equal(await ask([reopening(at(12), later)]), true);
  assert.equal(await ask([reopening(sha, later)]), true);
  assert.equal(await ask([reopening(at(15), later)]), false);
  for (const change of [
    { path: 'other' },
    { head_branch: 'other' },
    { conclusion: 'failure' },
    { display_title: 'Reopen Canary for a repair in main' },
    { updated_at: 'never' },
  ])
    await assert.rejects(
      ask([{ ...reopening(at(12), later), ...change }]),
      /unreadable Canary reopening/u
    );
});
