import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import {
  implies,
  parseCondition,
  scanJob,
  scanWorkflowJobs,
} from './deploy-coordinator-effect-guard.mjs';

const require = createRequire(import.meta.url);
const { readAllWorkflows } = require('./workflow-yaml-test-helper');
const workflows = readAllWorkflows(undefined, { raw: true });

const POSITIVE = "steps.coordinator.outputs.publish == 'true'";
const coordinator = (phase, extra = {}) => ({
  uses: './.github/actions/deploy-coordinator',
  with: { phase },
  ...(phase === 'begin' && { id: 'coordinator' }),
  ...extra,
});
const effect = (condition, extra = {}) => ({
  name: 'Publish',
  run: 'node scripts/ci/serving-workers.mjs publish app sha out',
  ...(condition !== undefined && { if: condition }),
  ...extra,
});
const job = (...steps) => ({
  steps: [
    coordinator('begin'),
    coordinator('check', { if: POSITIVE }),
    ...steps,
  ],
});
const rules = (value) => scanJob(value).map((offender) => offender.rule);

test('the composite publish output defaults to false', () => {
  const action = readFileSync(
    new URL(
      '../../.github/actions/deploy-coordinator/action.yml',
      import.meta.url
    ),
    'utf8'
  );
  assert.match(
    action,
    /value: \$\{\{ steps\.begin\.outputs\.publish \|\| 'false' \}\}/
  );
  assert.doesNotMatch(action, /outputs\.publish \|\| 'true'/);
});

for (const [label, condition] of [
  ['no condition', undefined],
  ['always()', 'always()'],
  ['always() with the positive gate', `always() && ${POSITIVE}`],
  ['!cancelled()', `\${{ !cancelled() && ${POSITIVE} }}`],
  ['failure() without a started effect', `failure() && ${POSITIVE}`],
  ['a negative gate', "steps.coordinator.outputs.publish != 'false'"],
  ['an alternative branch', `${POSITIVE} || inputs.force`],
  ['a negated gate', `!(${POSITIVE})`],
  ['an unrelated condition', "inputs.release == 'yes'"],
  ['an output of an ungated step', "steps.other.outputs.go == 'true'"],
  ['a skip that is not a rehearsal', "steps.coordinator.outcome == 'skipped'"],
])
  test(`rejects an effect step with ${label}`, () => {
    assert.deepEqual(rules(job(effect(condition))), ['ungated-effect']);
  });

test('macOS upload requires an explicit publish grant', () => {
  const run = 'bash scripts/desktop-deployment/mac-app-store-upload.sh';
  assert.deepEqual(rules(job({ run })), ['ungated-effect']);
  assert.deepEqual(rules(job({ run, if: POSITIVE })), []);
});

test('accepts positive, transitive and recovery gates', () => {
  const admitted = job(
    { id: 'admission', if: POSITIVE, run: 'echo admitted' },
    effect("steps.admission.outputs.superseded == 'false'", { id: 'publish' }),
    effect(`success() && ${POSITIVE} && inputs.release`),
    effect("(failure() || cancelled()) && steps.publish.outputs.version != ''")
  );
  assert.deepEqual(rules(admitted), []);
});

test('a recovery needs proof that the gated effect started', () => {
  for (const condition of [
    "failure() || steps.publish.outputs.version != ''",
    "failure() && steps.publish.outcome != 'success'",
    "failure() && steps.admission.outcome == 'success'",
  ])
    assert.deepEqual(
      rules(
        job(
          { id: 'admission', if: POSITIVE, run: 'echo admitted' },
          effect(POSITIVE, { id: 'publish' }),
          effect(condition)
        )
      ),
      ['ungated-effect'],
      condition
    );
});

test('a rehearsal skip is accepted only from a rehearsal-gated begin', () => {
  const rehearsal = {
    steps: [
      coordinator('begin', { if: '${{ !inputs.rehearse }}' }),
      effect(`steps.coordinator.outcome == 'skipped' || ${POSITIVE}`),
    ],
  };
  assert.deepEqual(rules(rehearsal), []);
});

test('a job whose provider write is unrecognised is an offender', () => {
  assert.deepEqual(rules(job({ if: POSITIVE, run: 'new-publisher ship' })), [
    'no-effect-step',
  ]);
});

test('the expression reader keeps calls and strings whole', () => {
  const node = parseCondition("contains(github.ref, '||') && (a || b)");
  assert.equal(
    implies(node, (atom) => atom === "contains(github.ref, '||')"),
    true
  );
  assert.equal(
    implies(node, (atom) => atom === 'a'),
    false
  );
});

const stepsOf = (workflow) =>
  Object.values(workflow.jobs).flatMap((value) => value.steps ?? []);

for (const [file, name, condition] of [
  ['colab-cloudflare.yaml', 'Deploy the verified revision', 'always()'],
  ['colab-cloudflare.yaml', 'Deploy the verified revision', undefined],
  [
    'tasks-cloudflare.yaml',
    'Upload, smoke at zero traffic, then publish and observe',
    `\${{ !cancelled() && ${POSITIVE} }}`,
  ],
  ['supabase-production.yaml', 'Deploy migrations to production', 'always()'],
  [
    'meet-cloudflare.yaml',
    'Deploy signaling before the frontend',
    "steps.admission.outputs.superseded != 'true' && (inputs.realtime_only == true || steps.coordinator.outputs.publish == 'true')",
  ],
])
  test(`kills ${file} "${name}" gated by ${condition ?? 'nothing'}`, () => {
    const mutated = structuredClone(workflows[file]);
    const step = stepsOf(mutated).find((value) => value.name === name);
    assert.ok(step, `${file} has no step ${name}`);
    if (condition === undefined) delete step.if;
    else step.if = condition;
    // A recovery of that step loses its proof of admission and is named too.
    assert.ok(
      scanWorkflowJobs(mutated).some((offender) => offender.step === name)
    );
  });

test('no live workflow runs an effect without a positive publish', () => {
  const offenders = Object.entries(workflows).flatMap(([file, workflow]) =>
    scanWorkflowJobs(workflow).map((offender) => ({ file, ...offender }))
  );
  assert.deepEqual(offenders, []);
});
