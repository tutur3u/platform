const assert = require('node:assert/strict');
const { test } = require('node:test');
const { file, ios, jobs, runs, shipNow } = require('./easy-job-graph');

test('an iPhone file asked for by hand is signed and checked, not uploaded', () => {
  assert.deepEqual(
    runs('workflow_dispatch', { ...file, platform: 'ios' }),
    ios
  );
});

test('an iPhone app that fails one check goes no further', () => {
  for (const name of ios) {
    const inputs = { ...file, platform: 'ios' };
    const ran = runs('workflow_dispatch', inputs, { fail: [name] });
    const later = ios.filter((job) =>
      [jobs[job].needs ?? []].flat().includes(name)
    );
    assert.ok(ran.includes(name));
    for (const job of later) assert.ok(!ran.includes(job), `${name}: ${job}`);
  }
});

test('automatic previews are uploaded only when something changed', () => {
  const delivery = ['upload-internal', 'receipt'];
  for (const [event, inputs] of [
    ['push'],
    ['schedule'],
    ['workflow_dispatch', shipNow],
  ]) {
    const ran = runs(event, inputs);
    for (const job of [...ios, ...delivery]) assert.ok(ran.includes(job), job);
    for (const options of [{ changed: '' }, { fail: ['changes'] }])
      assert.deepEqual(runs(event, inputs, options), [
        'check-ci',
        'admit',
        'allocate',
        'changes',
      ]);
  }
});
