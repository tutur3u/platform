const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  apis,
  cite,
  entry,
  github,
  history,
  now,
  one,
  only,
  publicKey,
  result,
  sealed,
  two,
} = require('./unit-test-reuse-test-helper');
const { lifetimeMs } = require('./unit-test-store');
const {
  confirmed,
  decide,
  joinCandidates,
  joinEvidence,
  recording,
  watch,
} = require('./unit-test-watch');

const evidence = (code, digest = one, role = 'main', dir = cite) => ({
  role,
  results: { [dir]: { digest, code } },
});
const offer = (dir = cite, digest = one) => ({
  results: { [dir]: result(digest) },
});
const watched = (options) =>
  watch({
    evidence: [evidence(0)],
    github: github({}),
    publicKey,
    now,
    ...options,
  });

test('a result is signed only if the shard passed the same digest', async () => {
  const joined = joinCandidates([offer()]);
  assert.deepEqual(confirmed([evidence(0)], joined), { [cite]: result() });
  for (const other of [
    evidence(0, two),
    evidence(1),
    { role: 'main', results: {} },
  ])
    assert.deepEqual(confirmed([other], joined), {});
  assert.deepEqual(
    Object.keys(joinCandidates([offer(cite), offer(apis)]).results),
    [cite, apis]
  );
  assert.throws(() => joinCandidates([offer(), offer()]), /twice/);
  await assert.rejects(watched({ evidence: [evidence(null)] }), /No result/);
  assert.throws(() => joinEvidence([evidence(0), evidence(0)]), /Two results/);
  assert.throws(
    () => joinEvidence([evidence(0, one, 'pull request')]),
    /not from main/
  );
});

test('a planted wrong result is found and stops reuse', async () => {
  const failed = { evidence: [evidence(1)] };
  const verdict = await watched(failed);
  assert.equal(verdict.good, false);
  assert.equal(verdict.stop, true);
  assert.deepEqual(verdict.results, {});
  assert.match(verdict.reason, /packages\/cite passed in run 50/);
  // Expired results cannot reach a pull request any more.
  const later = await watched({ ...failed, now: now + lifetimeMs });
  assert.equal(later.stop, false);
  // An answer that is missing is not a good answer.
  const broken = { ...github({}), download: async () => sealed().fill(0) };
  await assert.rejects(watched({ ...failed, github: broken }));
  const cut = {
    ...github({}),
    mainArtifacts: async () => ({ own: [], all: [entry(1)], complete: false }),
  };
  await assert.rejects(watched({ ...failed, github: cut }), /Not all/);
});

// Places artifacts like the pinned download action: it makes one folder per
// artifact only if there are two or more, and none with `merge-multiple`.
function downloads(t) {
  const { readWorkflow } = require('./workflow-yaml-test-helper');
  const { jobs } = readWorkflow('turbo-unit-tests.yaml');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'unit-test-watch-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const uploadOf = (prefix) =>
    ['test-shards', 'record-unit-tests']
      .flatMap((id) => jobs[id].steps)
      .find((step) => step.with?.name?.startsWith(prefix)).with;
  const place = (kind, contents) => {
    const prefix = `unit-test-${kind}-`;
    const { with: options } = jobs['watch-unit-tests'].steps.find(
      (step) => step.with?.pattern === prefix + '*'
    );
    const flat = options['merge-multiple'] || contents.length === 1;
    for (const [machine, content] of contents.entries()) {
      const fill = (text) => text.replace(/\$\{\{[^}]*\}\}/, machine);
      const { name, path: file } = uploadOf(prefix);
      const folder = path.join(root, options.path, flat ? '' : fill(name));
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(
        path.join(folder, path.basename(fill(file))),
        typeof content === 'string' ? content : JSON.stringify(content),
        { flag: 'wx' }
      );
    }
  };
  const run = (options) =>
    decide({
      folder: path.join(root, '.turbo/unit-tests'),
      shards: 2,
      github: github({}),
      publicKey,
      now,
      ...options,
    });
  return { place, run };
}
const shards = (code = 0) => [evidence(code), evidence(0, one, 'main', apis)];

test('results of one and of two recording machines are read', async (t) => {
  for (const [offers, signed] of [
    [[], []],
    [[offer()], [cite]],
    [
      [offer(), offer(apis)],
      [cite, apis],
    ],
  ]) {
    const { place, run } = downloads(t);
    place('evidence', shards());
    place('candidate', offers);
    const { verdict, recorded, problem } = await run();
    assert.equal(problem, undefined);
    assert.equal(verdict.good, true);
    assert.equal(recorded, offers.length);
    assert.deepEqual(Object.keys(verdict.results), signed);
  }
  const single = downloads(t);
  single.place('evidence', [evidence(0)]);
  assert.equal((await single.run({ shards: 1 })).verdict.good, true);
});

test('a broken recording never stops the comparison', async (t) => {
  for (const broken of [
    ['not json'],
    ['{}'],
    [offer(), offer()],
    [{ results: { [cite]: { ...result(), files: { '../x': '' } } } }],
    [{ results: { [cite]: { ...result(), files: undefined } } }],
  ]) {
    const { place, run } = downloads(t);
    place('evidence', shards());
    place('candidate', broken);
    const { verdict, problem } = await run();
    assert.ok(problem);
    assert.deepEqual(verdict, {
      good: true,
      stop: false,
      reason: '',
      results: {},
    });
    const failing = downloads(t);
    failing.place('evidence', shards(1));
    failing.place('candidate', broken);
    assert.equal((await failing.run()).verdict.stop, true);
  }
});

test('every fresh run is compared, also when nothing was recorded', async (t) => {
  const source = history([[50, 23, only(cite)]]);
  const passed = downloads(t);
  passed.place('evidence', shards());
  const { verdict } = await passed.run({ github: source });
  assert.deepEqual(verdict, {
    good: true,
    stop: false,
    reason: '',
    results: {},
  });
  const failed = downloads(t);
  failed.place('evidence', shards(1));
  assert.equal((await failed.run({ github: source })).verdict.stop, true);
  const cut = downloads(t);
  cut.place('evidence', [evidence(0)]);
  const { good, stop, reason } = (await cut.run()).verdict;
  assert.deepEqual([good, stop], [false, false]);
  assert.match(reason, /some shards is missing/);
});

test('a recording left out on purpose does not look like a failed one', () => {
  const matrix = JSON.stringify({ include: [{}, {}] });
  const note = 'planned';
  const failed = (options) => recording(options).failed;
  const skipped = { note: 'Recording left out on purpose: run 2 of 4' };
  assert.deepEqual(recording({ ...skipped, matrix: '', recorded: 0 }), {
    failed: false,
    line: skipped.note,
  });
  assert.equal(failed({ note, matrix, recorded: 2 }), false);
  assert.equal(failed({ note, matrix, recorded: 1 }), true);
  assert.equal(failed({ note, matrix, recorded: 0 }), true);
  assert.equal(failed({ note, matrix, problem: 'x' }), true);
  // The planning job writes a note whenever it gets to a decision.
  assert.equal(failed({ note: '', matrix: '', recorded: 0 }), true);
});
