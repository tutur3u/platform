import assert from 'node:assert/strict';
import test from 'node:test';
import '../worker-test-runtime.mjs';
import { command, exited, payload } from './test-support.mjs';

const { checkLanguages, judgeCases, judgeReport, parseJudgeCommand } =
  await import('./job.ts');

test('a well-formed command is read and anything else is refused', () => {
  assert.deepEqual(parseJudgeCommand(command(payload())), payload());
  const refused = {
    'another command': ['python3', 'main.py'],
    'an extra argument': [...command(payload()), 'x'],
    'no payload': ['__ttr_judge_v1__'],
    'not base64url': ['__ttr_judge_v1__', '{"a":1}'],
    'not JSON': ['__ttr_judge_v1__', 'AAAA'],
    'too long': ['__ttr_judge_v1__', 'A'.repeat(48_001)],
    'a language without a machine': command(payload({ language: 'java' })),
    'no cases': command(payload({ cases: [] })),
    'eleven cases': command(
      payload({ cases: Array(11).fill(payload().cases[0]) })
    ),
    'a long source': command(payload({ source: 'x'.repeat(16_001) })),
    'NUL in the source': command(payload({ source: 'a\0b' })),
  };
  for (const [name, value] of Object.entries(refused))
    assert.equal(parseJudgeCommand(value), undefined, name);
});

test('half a character is replaced before it can reach the launcher', () => {
  const half = 'a\ud800';
  const job = parseJudgeCommand(
    command(
      payload({
        source: `print("${half}")`,
        cases: [{ input: half, expected: half, visible: true }],
      })
    )
  );
  assert.equal(job.source, 'print("a\ufffd")');
  assert.deepEqual(job.cases, [
    { input: 'a\ufffd', expected: 'a\ufffd', visible: true },
  ]);
});

test('only the current input enters the machine, visible cases first', async () => {
  const job = payload({
    cases: [
      { input: 'h1', expected: 'secret-one', visible: false },
      { input: 'v1', expected: 'open-one', visible: true },
      { input: 'h2', expected: 'secret-two', visible: false },
      { input: 'v2', expected: 'open-two', visible: true },
    ],
  });
  const launches = [];
  const results = await judgeCases(job, async (input) => {
    launches.push(input);
    return exited(`out ${input.stdin}`);
  });
  assert.deepEqual(
    launches.map(({ stdin }) => stdin),
    ['v1', 'v2', 'h1', 'h2']
  );
  for (const input of launches)
    assert.deepEqual(Object.keys(input).sort(), [
      'language',
      'mode',
      'source',
      'stdin',
    ]);
  assert.doesNotMatch(JSON.stringify(launches), /secret-|open-/u);
  // The learner's page reads a result's position as its case number.
  assert.deepEqual(
    results.map(({ index, visible }) => [index, visible]),
    [
      [0, false],
      [1, true],
      [2, false],
      [3, true],
    ]
  );
  for (const hidden of results.filter(({ visible }) => !visible))
    assert.deepEqual(
      Object.keys(hidden).sort(),
      ['index', 'passed', 'reason', 'visible'],
      'a hidden case shows its verdict alone'
    );
});

test('each way a program can end has its own reason', async () => {
  const cases = [
    [exited('a\n\n'), 'passed'],
    [exited('a', { stderr: 'DeprecationWarning' }), 'passed'],
    [exited(' a'), 'wrong_answer'],
    [exited('', { stderr: 'a' }), 'wrong_answer'],
    [exited('a', { exitCode: 1 }), 'runtime_error'],
    [exited('a', { exitCode: 124, outcome: 'timeout' }), 'time_limit'],
    [exited('a', { exitCode: 125, outcome: 'output_limit' }), 'output_limit'],
  ];
  for (const [run, reason] of cases) {
    const [result] = await judgeCases(payload(), async () => run);
    assert.equal(result.reason, reason);
    assert.equal(result.passed, reason === 'passed');
  }
});

test('a program killed without a message is told about memory', async () => {
  const [killed] = await judgeCases(payload(), async () =>
    exited('', { exitCode: 137 })
  );
  assert.equal(killed.reason, 'runtime_error');
  assert.match(killed.stderr, /too much memory/u);
  const [named] = await judgeCases(payload(), async () =>
    exited('', { exitCode: 1, stderr: 'MemoryError' })
  );
  assert.equal(named.stderr, 'MemoryError');
});

test('a machine that gives no answer fails the job instead of a case', async () => {
  await assert.rejects(
    judgeCases(payload(), async () => {
      throw new Error('machine gone');
    })
  );
});

test('the report is bounded, storable text', async () => {
  const [result] = await judgeCases(payload(), async () =>
    exited(`\0${'x'.repeat(4094)}\u{1F600}tail`, {
      stderr: 'e'.repeat(9000),
      durationMs: 999_999,
    })
  );
  const report = judgeReport([result]);
  assert.equal(report.includes('\\u0000'), false);
  const parsed = JSON.parse(report);
  assert.equal(parsed.total, 1);
  assert.equal(parsed.passed, false);
  assert.equal(parsed.results[0].output.length, 4096);
  assert.equal(parsed.results[0].output.isWellFormed(), true);
  assert.equal(parsed.results[0].stderr.length, 4096);
  assert.equal(parsed.results[0].durationMs, 120_000);
});

test('a language is offered only if right passes and wrong is refused', async () => {
  const honest = async ({ source, stdin }) => {
    const [a, b] = stdin.split(' ').map(Number);
    return exited(String(source.includes('a - b') ? a - b : a + b));
  };
  assert.deepEqual(await checkLanguages(honest), ['python', 'javascript']);
  assert.deepEqual(
    await checkLanguages(async (input) =>
      input.language === 'python' ? honest(input) : exited('42')
    ),
    ['python'],
    'a judge that accepts everything is not ready'
  );
  assert.deepEqual(
    await checkLanguages(async () => exited('')),
    [],
    'a judge that refuses everything is not ready'
  );
});
