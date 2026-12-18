import assert from 'node:assert/strict';
import test from 'node:test';
import {
  context,
  emittedTarget,
  ENTRY,
  NOW,
  SEAL_RUN_ID,
  SEAL_SHA,
} from './web-vinext-hosted-operator-baseline.fixture.mjs';
import {
  loadOperatorBaseline,
  OPERATOR_BASELINE_CHECKS,
  OPERATOR_BASELINE_FAILURES as FAIL,
  OPERATOR_BASELINES,
  operatorBaseline,
  operatorBaselineInput,
  proveOperatorBaseline,
} from './web-vinext-hosted-operator-baseline.mjs';

const OTHER = '00000000-0000-4000-8000-0000000000ff';
const dispatch = (edit = {}) => ({
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  VINEXT_INDEPENDENT_RELEASE: 'true',
  VINEXT_OPERATOR_BASELINE: `api-core=${ENTRY.version}`,
  VINEXT_OPERATOR_BASELINE_SEAL_RUN_ID: SEAL_RUN_ID,
  ...edit,
});
// The fixed message is the whole message: nothing is appended to it.
const refusal = (text) =>
  new RegExp(`^(?:Assertion)?Error[^:]*: ${text}$`, 'u');

test('the allowlist holds one api-core entry that expires by 25 Dec 23:59 ICT', () => {
  assert.deepEqual(OPERATOR_BASELINES, [
    {
      family: 'api-core',
      version: '37abd487-518a-4cb7-a13c-cb357169d352',
      predecessor: 'ae496e45-02fd-467e-9a2e-ee3e6280d5f7',
      binding: 'ABUSE_GUARD_FAMILIES',
      from: 'proxy,ratelimit,integrity,replay',
      to: 'proxy,ratelimit,integrity,replay,live',
      until: '2026-12-25T16:59:59Z',
    },
  ]);
  assert.ok(Object.isFrozen(OPERATOR_BASELINES[0]));
});

test('admission admits only the listed entry for an independent release', () => {
  const admitted = operatorBaselineInput(dispatch(), ['api-core'], NOW);
  assert.equal(admitted.entry, ENTRY);
  assert.equal(admitted.runId, SEAL_RUN_ID);
  const atExpiry = Date.parse(ENTRY.until);
  assert.ok(operatorBaselineInput(dispatch(), ['api-core'], atExpiry));
});

test('with the inputs unset, or off dispatch, admission names nothing', () => {
  const unset = dispatch({
    VINEXT_OPERATOR_BASELINE: '',
    VINEXT_OPERATOR_BASELINE_SEAL_RUN_ID: '',
  });
  assert.equal(operatorBaselineInput(unset, ['api-core'], NOW), undefined);
  const { GITHUB_EVENT_NAME: _, ...env } = dispatch();
  for (const event of ['workflow_run', undefined])
    assert.equal(
      operatorBaselineInput(
        { ...env, GITHUB_EVENT_NAME: event },
        ['api-core'],
        NOW
      ),
      undefined
    );
});

test('admission refuses every input outside the one-shot entry', () => {
  const cases = [
    { VINEXT_OPERATOR_BASELINE: `api-core=${OTHER}` },
    { VINEXT_OPERATOR_BASELINE: `api-core=${ENTRY.predecessor}` },
    { VINEXT_OPERATOR_BASELINE: `api-ops=${ENTRY.version}` },
    { VINEXT_OPERATOR_BASELINE: `api-core=${ENTRY.version.toUpperCase()}` },
    { VINEXT_OPERATOR_BASELINE: `api-core=${ENTRY.version},api-core=${OTHER}` },
    { VINEXT_OPERATOR_BASELINE: ENTRY.version },
    { VINEXT_OPERATOR_BASELINE: '' },
    { VINEXT_OPERATOR_BASELINE_SEAL_RUN_ID: '' },
    { VINEXT_OPERATOR_BASELINE_SEAL_RUN_ID: '0' },
    { VINEXT_OPERATOR_BASELINE_SEAL_RUN_ID: 'run' },
    { VINEXT_INDEPENDENT_RELEASE: 'false' },
    { VINEXT_INDEPENDENT_RELEASE: undefined },
    { VINEXT_ROLLBACK_RUN_ID: '50000000000' },
    { VINEXT_ACCEPT_LEFTOVERS: `api-core=${OTHER}` },
    { VINEXT_LEFTOVER_SEAL_RUN_IDS: SEAL_RUN_ID },
  ];
  for (const edit of cases)
    assert.throws(
      () => operatorBaselineInput(dispatch(edit), ['api-core'], NOW),
      refusal(FAIL.input),
      JSON.stringify(edit)
    );
  // One family only: any other family's failure would spend the exception.
  for (const families of [
    ['api-ops', 'dashboard'],
    ['api-core', 'api-ops'],
    ['api-ops', 'api-core'],
  ])
    assert.throws(
      () => operatorBaselineInput(dispatch(), families, NOW),
      refusal(FAIL.input),
      families.join(',')
    );
});

test('admission refuses the entry after its expiry', () => {
  const late = Date.parse(ENTRY.until) + 1;
  assert.throws(
    () => operatorBaselineInput(dispatch(), ['api-core'], late),
    refusal(FAIL.expired)
  );
});

test('the proof returns the build the named version serves', async (t) => {
  const value = context(t);
  assert.equal(
    await proveOperatorBaseline(ENTRY, value.seal, value, value.now),
    SEAL_SHA
  );
});

const binding = (version, name) =>
  version.resources.bindings.find((item) => item.name === name);

const REFUSALS = [
  ['expired', (v) => (v.now = Date.parse(ENTRY.until) + 1)],
  ['input', (v) => (v.target = { ...v.target, family: 'api-ops' })],
  ['serving', (v) => (v.current.id = OTHER)],
  ['serving', (v) => (v.deployment.versions[0].percentage = 90)],
  [
    'serving',
    (v) =>
      v.deployment.versions.push({
        version_id: ENTRY.predecessor,
        percentage: 0,
      }),
  ],
  ['latest', (v) => (v.latestId = OTHER)],
  ['predecessor', (v) => v.recent.items.reverse()],
  ['predecessor', (v) => (v.recent.items[1].id = OTHER)],
  ['predecessor', (v) => (v.previous.number = 159)],
  ['predecessor', (v) => (v.previous.id = OTHER)],
  ['annotations', (v) => (v.current.annotations['workers/message'] = 'x')],
  ['annotations', (v) => (v.current.annotations['workers/tag'] = 'x')],
  ['annotations', (v) => delete v.previous.annotations['workers/message']],
  [
    'annotations',
    (v) => (v.previous.resources.script_runtime.assets.raw_headers = ''),
  ],
  ['seal', (v) => (v.previous.annotations['workers/tag'] = 'c'.repeat(64))],
  ['seal', (v) => (v.seal.sha = 'f'.repeat(40))],
  ['seal', (v) => delete v.seal.targets['api-core']],
  ['seal', (v) => (v.previous.annotations['workers/triggered_by'] = 'api')],
  [
    'runtime',
    (v) =>
      (v.current.resources.script_runtime.compatibility_date = '2026-12-01'),
  ],
  [
    'runtime',
    (v) => v.current.resources.script_runtime.compatibility_flags.pop(),
  ],
  [
    'runtime',
    (v) => (v.current.resources.script_runtime.usage_model = 'bundled'),
  ],
  [
    'runtime',
    (v) => (v.current.resources.script_runtime.limits = { cpu_ms: 50 }),
  ],
  [
    'runtime',
    (v) => (v.current.resources.script_runtime.assets.html_handling = 'auto'),
  ],
  ['runtime', (v) => (v.current.resources.script_runtime.unknown = true)],
  ['runtime', (v) => (v.previous.resources.script_runtime.unknown = true)],
  [
    'runtime',
    (v) => (v.current.resources.script.handlers = ['fetch', 'scheduled']),
  ],
  ['runtime', (v) => (v.current.resources.script.placement_mode = 'smart')],
  ['runtime', (v) => (v.current.resources.script.unknown = true)],
  ['runtime', (v) => (v.current.resources.unknown = true)],
  ['runtime', (v) => (v.current.unknown = true)],
  [
    'bindings',
    (v) =>
      v.current.resources.bindings.push({
        name: 'NEW',
        type: 'plain_text',
        text: 'x',
      }),
  ],
  ['bindings', (v) => v.current.resources.bindings.splice(1, 1)],
  [
    'bindings',
    (v) => (binding(v.current, 'SITE').text = 'https://example.com'),
  ],
  ['bindings', (v) => (binding(v.current, 'TOKEN').type = 'plain_text')],
  ['bindings', (v) => (binding(v.current, 'ASSETS').type = 'service')],
  ['bindings', (v) => (binding(v.current, ENTRY.binding).type = 'secret_text')],
  ['bindings', (v) => (binding(v.current, ENTRY.binding).extra = 'x')],
  [
    'bindings',
    (v) => v.current.resources.bindings.push(binding(v.current, 'SITE')),
  ],
  [
    'guardFamilies',
    (v) =>
      (binding(v.previous, ENTRY.binding).text = 'proxy,ratelimit,integrity'),
  ],
  [
    'guardFamilies',
    (v) => (binding(v.current, ENTRY.binding).text = `${ENTRY.to},meet`),
  ],
  [
    'guardFamilies',
    (v) => (binding(v.current, ENTRY.binding).text = ENTRY.from),
  ],
  [
    'guardFamilies',
    (v) =>
      (binding(v.current, ENTRY.binding).text =
        'proxy,ratelimit,integrity,live'),
  ],
  [
    'modules',
    (v) =>
      (v.modules.modules[0].content_base64 =
        Buffer.from('x').toString('base64')),
  ],
  ['modules', (v) => v.modules.modules.pop()],
  [
    'modules',
    (v) => v.modules.modules.push({ name: 'extra.mjs', content_base64: '' }),
  ],
];

test('the proof refuses every difference with its fixed check', async (t) => {
  for (const [check, edit] of REFUSALS) {
    const value = context(t, edit);
    await assert.rejects(
      proveOperatorBaseline(ENTRY, value.seal, value, value.now),
      refusal(FAIL[check]),
      `${check}: ${edit}`
    );
  }
});

test('a new seal that would drop or change the listed value is refused', async (t) => {
  for (const emitted of [ENTRY.from, `${ENTRY.to},meet`, null]) {
    const value = context(
      t,
      (v) => (v.target = emittedTarget(t, ENTRY, emitted))
    );
    await assert.rejects(
      proveOperatorBaseline(ENTRY, value.seal, value, value.now),
      refusal(FAIL.guardFamilies)
    );
  }
});

test('an unreadable predecessor, listing or module set refuses', async (t) => {
  for (const read of ['recent', 'readVersion', 'readModules']) {
    const value = context(t);
    value.reads[read] = async () => {
      throw new Error('Cloudflare request failed');
    };
    await assert.rejects(
      proveOperatorBaseline(ENTRY, value.seal, value, value.now),
      refusal(FAIL.read),
      read
    );
  }
});

test('the re-check refuses any change since the preimage', () => {
  const hook = operatorBaseline(ENTRY, {}, () => NOW);
  const before = {
    deployment: { id: 'd1' },
    version: { id: ENTRY.version },
    latestId: ENTRY.version,
    sha: SEAL_SHA,
  };
  hook.recheck(before, structuredClone(before));
  for (const edit of [
    (b) => (b.deployment.id = 'd2'),
    (b) => (b.version.id = OTHER),
    (b) => (b.latestId = OTHER),
    (b) => (b.sha = 'f'.repeat(40)),
  ]) {
    const again = structuredClone(before);
    edit(again);
    assert.throws(() => hook.recheck(before, again), refusal(FAIL.changed));
  }
});

test('loading refuses a prepared seal that admission did not name', () => {
  const unset = dispatch({
    VINEXT_OPERATOR_BASELINE: '',
    VINEXT_OPERATOR_BASELINE_SEAL_RUN_ID: '',
  });
  const plan = { families: { 'api-core': 'a'.repeat(64) } };
  assert.equal(loadOperatorBaseline(plan, '/nonexistent', unset), undefined);
  assert.throws(
    () =>
      loadOperatorBaseline(
        { ...plan, operatorBaselineSeal: { runId: SEAL_RUN_ID } },
        '/nonexistent',
        unset
      ),
    refusal(FAIL.input)
  );
  assert.throws(
    () =>
      loadOperatorBaseline(
        { ...plan, operatorBaselineSeal: { runId: '1' } },
        '/nonexistent',
        dispatch(),
        () => NOW
      ),
    refusal(FAIL.seal)
  );
});

test('every refusal has its own named receipt check', () => {
  const names = OPERATOR_BASELINE_CHECKS.map(([, name]) => name);
  assert.equal(new Set(names).size, Object.keys(FAIL).length);
  assert.ok(names.every((name) => /^operator-baseline-[a-z-]+$/u.test(name)));
  assert.ok(names.includes('operator-baseline-guard-families'));
});
