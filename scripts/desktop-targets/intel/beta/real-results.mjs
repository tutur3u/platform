import assert from 'node:assert/strict';

const model = 'real engine: a cloud model for Chat moves no work of its own';
const steps = [
  'no model so far',
  'another model of the same service',
  'only the model on this Mac is ever asked without a question',
  'off stays off until the person turns it on, and then without a model',
  'keys are used, renamed and removed',
];

export function checkResults(tap, log = console.log) {
  const lines = tap.split(/\r?\n/u);
  const cases = lines.filter((line) =>
    /^(?:not )?ok \d+ - real engine:/u.test(line)
  );
  for (const line of cases) log(line);
  for (const line of lines.filter((line) =>
    /^# (pass|fail|skipped) /u.test(line)
  ))
    log(line);
  const start = lines.indexOf('# Subtest: ' + model);
  assert(start >= 0, 'Missing real model test');
  const end = lines.findIndex(
    (line, index) => index > start && /^(?:not )?ok \d+ - /u.test(line)
  );
  const inner = lines
    .slice(start + 1, end < 0 ? undefined : end)
    .filter((line) => /^    (?:not )?ok \d+ - /u.test(line));
  for (const line of inner) log(line);
  assert(
    end > start && lines[end].replace(/^ok \d+ - /u, '') === model,
    'Real model test did not pass'
  );
  assert.deepEqual(
    inner,
    steps.map((name, index) => '    ok ' + (index + 1) + ' - ' + name),
    'Expected all five model steps to pass'
  );
  assert.equal(cases.length, 11, 'Expected all eleven real engine cases');
  assert(
    cases.every(
      (line) => line.startsWith('ok ') && !/# (SKIP|TODO)/iu.test(line)
    )
  );
}
