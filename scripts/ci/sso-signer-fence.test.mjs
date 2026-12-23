import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { operateFence } from './sso-signer-fence.mjs';

const KEY = 'k'.repeat(43);
const OLD_KEY = 'o'.repeat(43);

/** `ControlEntry` as the signer implements it, over one in-memory record. */
function signer({ mode = 'stopped', reply } = {}) {
  const calls = [];
  const fence = { mode, version: 3, updatedAtMs: 1 };
  const answer = (key) =>
    reply ??
    (key === KEY
      ? { ok: true, fence: { ...fence } }
      : { ok: false, error: 'unauthorized' });
  return {
    calls,
    fence,
    readFence: async (key) => {
      calls.push(['read']);
      return answer(key);
    },
    setFence: async (key, next, reason, ...planned) => {
      calls.push(['set', next, reason, ...planned]);
      if (key === KEY && !reply) {
        if (next === 'running' && planned[0] !== fence.version)
          return { ok: false, error: 'moved' };
        fence.mode = next;
        fence.version += 1;
      }
      return answer(key);
    },
  };
}
const variables = (action, reason, key = KEY) => ({
  SSO_SIGNER_FENCE_ACTION: action,
  SSO_SIGNER_FENCE_VERSION: action === 'running' ? '3' : '',
  SSO_SIGNER_FENCE_REASON: reason,
  SSO_SIGNER_CONTROL_KEY: key,
});

test('a read changes nothing', async () => {
  const control = signer();
  assert.deepEqual(await operateFence(control, variables('read')), {
    mode: 'stopped',
    version: 3,
  });
  assert.deepEqual(control.calls, [['read']]);
});

test('a set is sent once and confirmed by a read', async () => {
  for (const [action, ...planned] of [['running', 3], ['stopped']]) {
    const control = signer();
    assert.deepEqual(
      await operateFence(control, variables(action, 'Pilot check')),
      { mode: action, version: 4 }
    );
    assert.deepEqual(control.calls, [
      ['set', action, 'Pilot check', ...planned],
      ['read'],
    ]);
  }
});

test('a start planned before a stop is refused, a stop never is', async () => {
  const control = signer();
  await operateFence(control, variables('stopped', 'Incident'));
  await assert.rejects(
    operateFence(control, variables('running', 'Approved late')),
    /refused: moved/u
  );
  assert.equal(control.fence.mode, 'stopped');
  await operateFence(control, variables('stopped', 'Incident'));
  assert.equal(control.fence.version, 5);
});

test('during a rotation the current key is used', async () => {
  const rotation = JSON.stringify({ current: KEY, previous: OLD_KEY });
  const fence = await operateFence(
    signer(),
    variables('read', undefined, rotation)
  );
  assert.equal(fence.mode, 'stopped');
});

test('a bad action, reason or key never reaches the signer', async () => {
  for (const env of [
    variables(undefined, 'x'),
    variables('start', 'x'),
    variables('running', undefined),
    variables('running', '   '),
    variables('running', 'two\nlines'),
    variables('running', 'x'.repeat(201)),
    variables('running', 'x', 'short'),
    { ...variables('running', 'x'), SSO_SIGNER_CONTROL_KEY: undefined },
    variables('running', 'x', '{}'),
    ...[undefined, '', '-1', '1.5', '03', 'x'].map((version) => ({
      ...variables('running', 'x'),
      SSO_SIGNER_FENCE_VERSION: version,
    })),
  ]) {
    const control = signer();
    await assert.rejects(operateFence(control, env));
    assert.deepEqual(control.calls, []);
  }
});

test('a refusal, an odd reply or a concurrent change fails without a retry', async () => {
  await assert.rejects(
    operateFence(signer(), variables('running', 'x', OLD_KEY)),
    (error) =>
      /refused: unauthorized/u.test(error.message) &&
      !error.message.includes(OLD_KEY)
  );
  for (const reply of [
    {},
    { ok: true },
    { ok: true, fence: { mode: 'paused', version: 1 } },
    { ok: false, error: 'private detail' },
  ]) {
    const control = signer({ reply });
    await assert.rejects(
      operateFence(control, variables('running', 'x')),
      (error) => !error.message.includes('private detail')
    );
    assert.equal(control.calls.length, 1);
  }
  const moved = signer();
  moved.readFence = async () => ({
    ok: true,
    fence: { mode: 'stopped', version: 9 },
  });
  await assert.rejects(
    operateFence(moved, variables('running', 'x')),
    /moved again/u
  );
});

test('the workflow holds the control key in one protected step', () => {
  const workflow = readFileSync(
    new URL('../../.github/workflows/sso-signer-fence.yaml', import.meta.url),
    'utf8'
  );
  assert.match(workflow, /^ {4}environment: sso-signer-production$/mu);
  assert.match(workflow, /github\.ref == 'refs\/heads\/main'/u);
  assert.doesNotMatch(workflow, /pull_request|\bpush:|schedule:/u);
  const [before, step] = workflow.split('      - name: Operate the fence');
  assert.doesNotMatch(before, /CONTROL_KEY/u);
  assert.match(
    step,
    /^ {10}SSO_SIGNER_FENCE_VERSION: \$\{\{ inputs\.fence_version \}\}$/mu
  );
  // Inputs reach the script as variables, never as shell text.
  assert.doesNotMatch(step.split('run:')[1].split('\n')[0], /\$\{\{/u);
});
