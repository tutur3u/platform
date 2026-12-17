const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const source = path.resolve(
  __dirname,
  '../packages/sdk/src/cli/resources-slots.ts'
);

function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sdk-reclaim-race-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const admission = path.join(home, 'admission');
  fs.mkdirSync(admission);
  fs.writeFileSync(
    path.join(admission, 'owner.json'),
    JSON.stringify({
      scheduler: 2,
      pid: 2147483647,
      token: 'dead-preparation',
      tool: 'rollout',
      cwd: home,
      queuedAt: new Date().toISOString(),
    })
  );
  return { home, admission, marker: path.join(admission, 'reclaim') };
}

function run({ home, admission, marker }, script, status = 0) {
  const result = spawnSync(
    'bun',
    [
      '-e',
      `
const assert = require('node:assert/strict');
const fs = require('node:fs');
const p = require('node:fs/promises');
const home = ${JSON.stringify(home)};
const admission = ${JSON.stringify(admission)};
const marker = ${JSON.stringify(marker)};
const load = () => require(${JSON.stringify(source)}).withAdmission;
const bounded = () => { let attempts = 0; return () => ++attempts > 6; };
// Wall-clock cancel for waiters that must outlast another waiter's work.
// performance.now() stays monotonic when a test replaces Date.now.
const patient = (ms = 4000) => { const end = performance.now() + ms; return () => performance.now() > end; };
// A stalled handshake fails by name instead of letting the event loop drain.
const within = (promise, label, ms = 4000) => {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Timed out waiting for ' + label)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
};
function beforeRemoval(callback) {
  // Reproduce against both in-place deletion and atomic directory retirement.
  for (const name of ['rm', 'rename']) {
    const original = p[name];
    p[name] = async (target, ...args) => {
      if (target === admission && (name === 'rename' || args[0]?.recursive))
        await callback();
      return original(target, ...args);
    };
  }
}
// Keep the loop alive so an unresolved await cannot exit 0 without 'completed'.
const keepAlive = setInterval(() => {}, 1000);
(async () => {
${script}
console.log('completed');
})()
  .catch((error) => { console.error(error); process.exit(1); })
  .finally(() => clearInterval(keepAlive));`,
    ],
    { encoding: 'utf8', timeout: 10000 }
  );
  assert.equal(result.status, status, result.error?.message ?? result.stderr);
  if (status === 0) assert.equal(result.stdout.trim(), 'completed');
  return result;
}

function crashDuringReclaim(state) {
  const result = run(
    state,
    `
beforeRemoval(() => {
  fs.writeSync(1, String(process.pid) + '\\n');
  process.exit(47);
});
await load()(home, async () => assert.fail('entered before crash'), bounded(), 'setup');
`,
    47
  );
  const pid = Number(result.stdout.trim());
  assert.ok(Number.isSafeInteger(pid) && pid > 0, 'Expected the reclaimer PID');
  return pid;
}

test('recovers when a reclaimer exits before retiring admission', (t) => {
  const state = fixture(t);
  const pid = crashDuringReclaim(state);
  const record = fs.readFileSync(state.marker, 'utf8');
  run(
    state,
    `
assert.equal(await load()(home, async () => 'admitted', bounded(), 'setup'), 'admitted');
assert.equal(fs.existsSync(admission), false);
`
  );
  const { pid: recordedPid, processStart, lockedAt } = JSON.parse(record);
  assert.equal(recordedPid, pid);
  assert.ok(processStart);
  assert.ok(Number.isFinite(Date.parse(lockedAt)));
});

test('a live process with a reused reclaim PID does not block takeover', (t) => {
  const state = fixture(t);
  crashDuringReclaim(state);
  run(
    state,
    `
const previous = JSON.parse(fs.readFileSync(marker, 'utf8') || '{}');
fs.writeFileSync(marker, JSON.stringify({
  ...previous,
  pid: process.pid,
  processStart: previous.processStart?.replace(/:[0-9]+$/u, ':0'),
}));
assert.equal(await load()(home, async () => 'admitted', bounded(), 'setup'), 'admitted');
`
  );
});

test('two waiters cannot both take over a crashed reclaim or remove replacement admission', (t) => {
  const state = fixture(t);
  crashDuringReclaim(state);
  run(
    state,
    `
const original = p.link;
let claims = 0;
let removals = 0;
const ready = Promise.withResolvers();
const resume = Promise.withResolvers();
const firstEntered = Promise.withResolvers();
const finishFirst = Promise.withResolvers();
const candidates = Promise.withResolvers();
const loser = Promise.withResolvers();
p.link = async (from, to) => {
  if (!to.startsWith(marker + '.')) return original(from, to);
  if (++claims === 2) candidates.resolve();
  await candidates.promise;
  try {
    return await original(from, to);
  } catch (error) {
    loser.resolve(error.code);
    throw error;
  }
};
beforeRemoval(async () => {
  if (++removals === 1) {
    ready.resolve();
    await resume.promise;
  }
});
const withAdmission = load();
let entered = 0;
let replacementPublished = false;
const waitingBehindReplacement = Promise.withResolvers();
const wait = () => {
  const cancelled = patient();
  return withAdmission(home, async () => {
    if (++entered === 1) {
      firstEntered.resolve();
      await finishFirst.promise;
    }
    return 'admitted';
  }, () => {
    if (replacementPublished) waitingBehindReplacement.resolve();
    return cancelled();
  }, 'setup');
};
const waiters = [wait(), wait()];
assert.equal(await within(Promise.race([loser.promise, ...waiters]), 'the losing claim'), 'EEXIST');
await within(ready.promise, 'the first removal');
assert.equal(removals, 1);
resume.resolve();
await within(firstEntered.promise, 'the first waiter to enter');
const replacement = fs.readFileSync(admission + '/owner.json', 'utf8');
assert.notEqual(JSON.parse(replacement).token, 'dead-preparation');
replacementPublished = true;
await within(waitingBehindReplacement.promise, 'the loser to poll behind the replacement');
assert.equal(fs.readFileSync(admission + '/owner.json', 'utf8'), replacement);
assert.equal(entered, 1);
finishFirst.resolve();
assert.deepEqual(await within(Promise.all(waiters), 'both waiters'), ['admitted', 'admitted']);
assert.equal(fs.existsSync(admission), false);
`
  );
});

test('recovers when the first takeover also crashes', (t) => {
  const state = fixture(t);
  crashDuringReclaim(state);
  const { token } = JSON.parse(fs.readFileSync(state.marker, 'utf8'));
  const nextPid = crashDuringReclaim(state);
  const next = JSON.parse(fs.readFileSync(`${state.marker}.${token}`, 'utf8'));
  assert.equal(next.pid, nextPid);
  run(
    state,
    `
assert.equal(await load()(home, async () => 'admitted', bounded(), 'setup'), 'admitted');
assert.equal(fs.existsSync(admission), false);
`
  );
});

test('an unknown process start allows takeover only after its PID is gone', (t) => {
  const state = fixture(t);
  crashDuringReclaim(state);
  run(
    state,
    `
const record = JSON.parse(fs.readFileSync(marker, 'utf8'));
const previous = { ...record, processStart: null };
fs.writeFileSync(marker, JSON.stringify({ ...previous, pid: process.pid }));
const withAdmission = load();
assert.equal(await withAdmission(home, async () => 'unsafe', bounded(), 'setup'), undefined);
fs.writeFileSync(marker, JSON.stringify(previous));
assert.equal(await withAdmission(home, async () => 'admitted', bounded(), 'setup'), 'admitted');
`
  );
});

test('an unidentified legacy marker is left in place', (t) => {
  const state = fixture(t);
  fs.writeFileSync(state.marker, '');
  run(
    state,
    `
assert.equal(await load()(home, async () => 'unsafe', bounded(), 'setup'), undefined);
assert.equal(fs.readFileSync(marker, 'utf8'), '');
`
  );
});

test('an arbitrarily old reclaim stays exclusive while its owner is live', (t) => {
  const state = fixture(t);
  run(
    state,
    `
const ready = Promise.withResolvers();
const resume = Promise.withResolvers();
beforeRemoval(async () => {
  ready.resolve();
  await resume.promise;
});
const withAdmission = load();
const first = withAdmission(home, async () => 'first', bounded(), 'setup');
await within(ready.promise, 'the reclaim to reach removal');
const now = Date.now;
try {
  Date.now = () => now() + 365 * 86400 * 1000;
  const before = fs.readFileSync(marker, 'utf8');
  assert.equal(await withAdmission(home, async () => 'unsafe', bounded(), 'setup'), undefined);
  assert.equal(fs.readFileSync(marker, 'utf8'), before);
  const record = JSON.parse(before);
  assert.equal(record.pid, process.pid);
  assert.ok(record.processStart);
} finally {
  Date.now = now;
  resume.resolve();
}
assert.equal(await first, 'first');
`
  );
});
