import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  assertNotPublic,
  doomedOf,
  filesOf,
  forget,
  forgetKept,
  keptOf,
  withoutLost,
} from './cleanup.mjs';
import { CHECKS } from './contract.mjs';

const run = '42';
const green = Object.fromEntries(
  [...CHECKS, 'receipt'].map((name) => [name, 'success'])
);
const all = Object.keys(filesOf(run)).map((name, index) => ({
  id: 100 + index,
  name,
}));
const idsOf = (files) =>
  Object.fromEntries(
    files
      .filter(({ name }) => !name.includes('pictures'))
      .map(({ id, name }) => [name, String(id)])
  );

/** GitHub in memory. `answer` may give another answer for a request. */
function github(files, answer = () => null) {
  const left = new Map(files.map((one) => [String(one.id), one]));
  const send = async (method, path) => {
    const other = answer(method, path, left);
    if (other) return other;
    if (path.startsWith(`actions/runs/${run}/artifacts?`)) {
      const page = Number(path.match(/&page=(\d+)/u)[1]);
      const list = [...left.values()];
      const artifacts = list.slice((page - 1) * 3, page * 3);
      return { status: 200, value: { total_count: list.length, artifacts } };
    }
    const id = path.split('/').at(-1);
    if (!left.has(id)) return { status: 404, value: null };
    if (method === 'DELETE') left.delete(id);
    return { status: method === 'DELETE' ? 204 : 200, value: null };
  };
  return { left, send };
}
const ask = (files, change = {}, answer = undefined) => {
  const { left, send } = github(files, answer);
  const given = { run, results: green, ids: idsOf(all), ...change };
  const pause = async () => {};
  return { left, done: forget(given, { send, pause }) };
};
const namesIn = (left) => [...left.values()].map(({ name }) => name).sort();

test('both signed files, the receipt and pictures stay after a green run', async () => {
  const { left, done } = ask(all);
  assert.equal((await done).length, 2);
  assert.deepEqual(namesIn(left), [
    'stable-candidate-release-42',
    // The trial on fresh Macs comes after this run and updates to it.
    'stable-candidate-successor-42',
    'stable-pictures-1.0.0-42',
    'stable-pictures-1.0.3-42',
    'stable-pictures-1.1.0-42',
    'stable-pictures-1.1.1-42',
    'stable-pictures-1.1.1-idle-42',
    'stable-pictures-1.1.1-quit-42',
    'stable-pictures-1.1.1-reopen-42',
    'stable-pictures-1.1.1-restart-42',
    'stable-pictures-1.1.2-42',
    'stable-pictures-idle-answer-42',
    'stable-pictures-idle-clean-42',
    'stable-pictures-idle-deleted-42',
    'stable-pictures-idle-draft-42',
    'stable-receipt-42',
  ]);
});

const candidates = ['release', 'successor'].map(
  (part) => `stable-candidate-${part}-42`
);
const workflow = (name) =>
  readFileSync(
    new URL(`../../.github/workflows/${name}.yaml`, import.meta.url),
    'utf8'
  );
test('a green first run keeps all that the trial on fresh Macs downloads, locked', async () => {
  const wanted = [
    ...workflow('desktop-stable-place').matchAll(/artifact-ids: (.+)/gu),
  ].map(([, from]) => {
    const [, part] = /^\$\{\{ inputs\.(\w+)_id \}\}$/u.exec(from) ?? [];
    return `stable-candidate-${part}-42`;
  });
  assert.deepEqual([...new Set(wanted)].sort(), candidates);
  const { left, done } = ask(all);
  await done;
  const names = namesIn(left);
  for (const name of wanted) assert.ok(names.includes(name), `${name} is gone`);
  assert.ok(!names.some((name) => name.includes('unsigned')));
  // What stays under these names is only the folder with the encrypted copy.
  const [, upload] =
    workflow('desktop-stable-one-off').match(
      /name: stable-candidate-\$\{\{ matrix\.part \}\}-\$\{\{ github\.run_id \}\}\n +path: (.+)\n/u
    ) ?? [];
  assert.equal(upload, '${{ runner.temp }}/sealed/');
});

test('a failed check leaves both signed files, and nothing else', async () => {
  for (const change of [
    { receipt: 'failure' },
    { upgrade: 'failure', receipt: 'failure' },
    { idle: 'failure', receipt: 'skipped' },
  ]) {
    const { left, done } = ask(all, { results: { ...green, ...change } });
    await done;
    const names = namesIn(left).filter((name) => !name.includes('pictures'));
    assert.deepEqual(names, candidates);
  }
  assert.deepEqual(keptOf(run, green), candidates);
});

test('no app stays when it was not signed or somebody stopped the run', async () => {
  for (const change of [
    { sign: 'failure', permit: 'skipped' },
    { sign: undefined },
    // Nobody confirmed the approval again after the signing.
    { permit: 'failure' },
    { upgrade: 'cancelled' },
    { receipt: 'cancelled' },
  ]) {
    const results = { ...green, receipt: 'failure', ...change };
    const { left, done } = ask(all, { results });
    await done;
    assert.ok(namesIn(left).every((name) => name.includes('pictures')));
  }
  assert.equal(doomedOf(run, {}).length, 5);
});

test('a job that GitHub lost after its last step does not cost the signed files', async () => {
  const step = (name, conclusion = 'success') => ({ name, conclusion });
  const end = step('The checks ended in time');
  const whole = [step('Start without a network'), step('Go back', 'skipped')];
  const job = (steps, conclusion = 'cancelled') => ({ conclusion, steps });
  const lost = { ...green, upgrade: 'cancelled', receipt: 'failure' };
  const read = (results, jobs, change = {}) =>
    withoutLost(run, results, async (method, path) => {
      assert.equal(method, 'GET');
      assert.equal(path, `actions/runs/${run}/jobs?filter=latest&per_page=100`);
      const value = { jobs, total_count: jobs.length, ...change.value };
      return { status: 200, ...change, value };
    });
  const passed = job([...whole, end]);
  const other = job([step('Build'), step('Broken', 'failure')], 'failure');
  const result = await read(lost, [passed, other]);
  // It is no success, so there is no receipt either.
  assert.deepEqual(result, { ...lost, upgrade: 'failure' });
  const { left, done } = ask(all, { results: result });
  await done;
  const names = namesIn(left).filter((name) => !name.includes('pictures'));
  assert.deepEqual(names, candidates);
  for (const [results, jobs, change] of [
    // Somebody stopped it, or a limit did.
    [lost, [job([...whole, step(end.name, 'cancelled')])]],
    [lost, [job(whole)]],
    [lost, [job([step('Broken', 'failure'), end])]],
    [lost, [job(undefined)]],
    [lost, [passed, job([step('Start', 'cancelled')])]],
    [{ ...lost, idle: 'cancelled' }, [passed]],
    [{ ...lost, receipt: 'cancelled' }, [passed, passed]],
    [{ ...green, sign: 'cancelled' }, [passed]],
    // GitHub did not say it, or not all of it.
    [lost, []],
    [lost, [passed], { status: 500 }],
    [lost, [passed], { value: { total_count: 2 } }],
  ])
    assert.equal(await read(results, jobs, change), results);
  assert.equal(await withoutLost(run, green), green);
});

test('a run that broke off early has less to delete', async () => {
  const results = { build: 'failure', sign: 'skipped', receipt: 'failure' };
  const [first] = all;
  const { left, done } = ask([first], {
    results,
    ids: { [first.name]: '100' },
  });
  assert.deepEqual(await done, [{ id: '100', name: first.name }]);
  assert.equal(left.size, 0);
  // An upload can be there although its job could not say its number.
  const quiet = ask([first], { results, ids: {} });
  await quiet.done;
  assert.equal(quiet.left.size, 0);
});

test('a missing list or number is no proof', async () => {
  const lost = (method, path) =>
    path.includes('/runs/') ? { status: 500, value: null } : null;
  const unlisted = ask(all, {}, lost);
  await assert.rejects(unlisted.done, /may still be there/u);
  // What is known goes even then.
  assert.ok(!namesIn(unlisted.left).some((name) => name.includes('unsigned')));
  const short = (method, path) =>
    path.includes('/runs/')
      ? { status: 200, value: { total_count: 9, artifacts: [] } }
      : null;
  await assert.rejects(ask(all, {}, short).done, /may still be there/u);
  await assert.rejects(ask(all, { ids: {} }).done, /has no number/u);
  await assert.rejects(ask([]).done, /was never there/u);
});

test('a deletion that fails once is repeated, and one that lasts is red', async () => {
  let refused = 0;
  const once = (method) => {
    if (method !== 'DELETE' || refused) return null;
    refused += 1;
    return { status: 502, value: null };
  };
  const { left, done } = ask(all, {}, once);
  await done;
  assert.ok(!namesIn(left).some((name) => name.includes('unsigned')));
  const never = (method) =>
    method === 'DELETE' ? { status: 403, value: null } : null;
  await assert.rejects(ask(all, {}, never).done, /may still be there/u);
  const silent = (method, path) =>
    method === 'GET' && !path.includes('/runs/')
      ? { status: 0, value: null }
      : null;
  await assert.rejects(ask(all, {}, silent).done, /may still be there/u);
});

test('a person can delete what a failed check left', async () => {
  const path = '.github/workflows/desktop-stable-one-off.yaml';
  const failed = { path, status: 'completed', conclusion: 'failure' };
  const rest = all.filter(({ name }) => /candidate|pictures/u.test(name));
  const forgetIn = (value) => {
    const { left, send } = github(rest, (method, asked) => {
      if (asked.includes('/jobs?'))
        return { status: 200, value: { jobs: [failed], total_count: 1 } };
      if (asked.includes('/workflows/'))
        return { status: 200, value: { workflow_runs: [], total_count: 0 } };
      return asked === `actions/runs/${run}` ? { status: 200, value } : null;
    });
    return { left, done: forgetKept(run, { send, pause: async () => {} }) };
  };
  const { left, done } = forgetIn(failed);
  assert.deepEqual((await done).map(({ name }) => name).sort(), candidates);
  assert.ok(namesIn(left).every((name) => name.includes('pictures')));
  for (const change of [
    { conclusion: 'success' },
    { status: 'in_progress', conclusion: null },
    { path: '.github/workflows/other.yaml' },
  ]) {
    const refused = forgetIn({ ...failed, ...change });
    await assert.rejects(refused.done);
    assert.equal(refused.left.size, rest.length);
  }
});

test('kept refuses an active repeat, a green repeat and any successful receipt', async () => {
  const receipt = 'Write the receipt';
  const origin = {
    path: '.github/workflows/desktop-stable-one-off.yaml',
    status: 'completed',
    conclusion: 'failure',
  };
  for (const state of ['active', 'green', 'receipt', 'signing receipt']) {
    const send = async (method, path) => {
      assert.equal(method, 'GET');
      if (path === 'actions/runs/10') return { status: 200, value: origin };
      if (path.includes('/jobs?')) {
        const success = path.includes('/10/')
          ? state === 'signing receipt'
          : state === 'receipt';
        return {
          status: 200,
          value: {
            jobs: [
              { name: receipt, conclusion: success ? 'success' : 'failure' },
            ],
            total_count: 1,
          },
        };
      }
      if (path.includes('/workflows/'))
        return {
          status: 200,
          value: {
            total_count: 1,
            workflow_runs: [
              {
                id: 20,
                run_number: 1,
                display_title: 'stable-recheck test 10',
                status: state === 'active' ? 'in_progress' : 'completed',
                conclusion: state === 'green' ? 'success' : 'failure',
              },
            ],
          },
        };
      assert.fail(path);
    };
    await assert.rejects(
      forgetKept('10', { send, pause: async () => {} }),
      /repeat is active|repeat passed|receipt passed/u
    );
  }
});

test('a second attempt finishes what the first one began', async () => {
  const rest = all.filter(({ name }) => !name.includes('unsigned'));
  await assert.rejects(ask(rest).done, /was never there/u);
  const { left, done } = ask(rest, { attempt: '2' });
  await done;
  assert.ok(!namesIn(left).some((name) => name.includes('unsigned')));
});

test('unknown, renamed and doubled files are red', async () => {
  const more = { id: 900, name: 'something-else' };
  const { left, done } = ask([...all, more]);
  await assert.rejects(done, /unknown file/u);
  assert.ok(left.has('900'));
  const twin = { id: 901, name: 'stable-unsigned-successor-42' };
  const doubled = ask([...all, twin]);
  await assert.rejects(doubled.done, /there twice/u);
  assert.ok(!doubled.left.has('901'));
  const receipt = all.find(({ name }) => name.includes('receipt'));
  const ids = { ...idsOf(all), 'stable-unsigned-release-42': `${receipt.id}` };
  const renamed = ask(all, { ids });
  await assert.rejects(renamed.done, /another name/u);
  assert.ok(renamed.left.has(String(receipt.id)));
});

test('the website neither has nor names the private version', async () => {
  const none = async () => ({ status: 404, text: '' });
  await assertNotPublic(none);
  const list = (text) => async (url) =>
    url.endsWith('.json') ? { status: 200, text } : none();
  await assertNotPublic(list('{"currentRelease":"1.1.1"}'));
  await assert.rejects(
    assertNotPublic(list('{"currentRelease":"1.1.99"}')),
    /names the private/u
  );
  for (const status of [200, 302, 500])
    await assert.rejects(
      assertNotPublic(async () => ({ status, text: '' })),
      /has the private/u
    );
});
