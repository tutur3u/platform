import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { countIn, readNotices, verdict } from './network-check.mjs';

const read = (path) =>
  readFile(new URL(`../../${path}`, import.meta.url), 'utf8');

const line = (eventMessage, second) =>
  JSON.stringify({
    eventMessage,
    timestamp: `2026-12-24 06:00:0${second}.250000+0700`,
  });
const at = (second) => Date.parse(`2026-12-24T06:00:0${second}.250+07:00`);

test('it reads what macOS noticed, and nothing else', () => {
  const text = [
    'Filtering the log data using "subsystem"',
    line('Got local network blocked notification: pid: 41, uuid: A', 1),
    line('Showing local network alert for Tuturuuu', 2),
    line('Reading the local network settings', 3),
    '{"eventMessage":"Got local network bl',
  ].join('\n');
  assert.deepEqual(readNotices(text), [
    { at: at(1), pid: 41, question: false },
    { at: at(2), pid: Number.NaN, question: true },
  ]);
});

test('a notice counts for its own app and its own request', () => {
  const notices = [
    { at: 10, pid: 41, question: false },
    { at: 19, pid: 7, question: false },
    { at: 20, pid: 41, question: false },
    { at: 25, pid: 41, question: true },
  ];
  const spans = [
    { from: 10, to: 20 },
    { from: 20, to: 30 },
    { from: 30, to: 40 },
  ];
  assert.deepEqual(countIn(spans, new Set([41]), notices), [1, 1, 0]);
});

const quiet = { own: 0, reported: 0, listeners: [0, 0, 0] };
const noticed = { stopped: [1, 2, 1], questions: 1 };

test('a quiet app passes only on a Mac that notices all three', () => {
  assert.equal(verdict({ first: quiet, second: noticed }), 'PASS');
  for (const second of [
    { ...noticed, questions: 0 },
    { ...noticed, stopped: [1, 0, 1] },
    { ...noticed, stopped: [1, 1] },
  ])
    assert.equal(verdict({ first: quiet, second }), 'NOT PROVEN');
  for (const first of [
    { ...quiet, reported: 1 },
    { ...quiet, listeners: [0, 0] },
  ])
    assert.equal(verdict({ first, second: noticed }), 'NOT PROVEN');
});

test('a notice or a listener of the first app fails', () => {
  for (const first of [
    { ...quiet, own: 1, reported: 1 },
    { ...quiet, listeners: [0, 1, 0] },
    { ...quiet, listeners: [0, 0, 1] },
  ])
    for (const second of [noticed, { stopped: [], questions: 0 }])
      assert.equal(verdict({ first, second }), 'FAIL');
});

test('it runs by hand, from main, read-only and with two fixed files', async () => {
  const check = await read('.github/workflows/desktop-nightly-network.yaml');
  const on = check.split('\non:\n')[1].split('\npermissions:')[0];
  assert.equal(on, '  workflow_dispatch:\n');
  assert.equal(check.match(/permissions:/gu).length, 1);
  assert.match(
    check,
    /^permissions:\n {2}actions: read\n {2}contents: read\n\n/mu
  );
  assert.doesNotMatch(check, /secrets\.|vars\.|environment:|inputs\./u);
  assert.deepEqual(check.match(/^ {4}runs-on: .+$/gmu), [
    '    runs-on: macos-latest',
  ]);
  const [condition] = check.match(/^ {4}if: .+$/gmu);
  assert.match(condition, /github\.repository == 'tutur3u\/platform'/u);
  assert.match(condition, /github\.ref == 'refs\/heads\/main'/u);
  assert.equal(check.match(/_SHA256: [0-9a-f]{64}$/gmu).length, 2);
  assert.equal(check.match(/artifact-ids: \d+$/gmu).length, 2);
  assert.equal(check.match(/run-id: \d+$/gmu).length, 2);
  assert.match(check, /shasum -a 256 -c -/u);
  for (const [, command] of check.matchAll(/run: ([^]*?)(?=\n {6}- |$)/gu))
    assert.doesNotMatch(command, /\$\{\{/u);
  assert.equal(
    check.split('persist-credentials: false').length,
    check.split('actions/checkout@').length
  );
  for (const [, reference] of check.matchAll(/uses: (\S+)/gu))
    assert.match(reference, /^actions\/[\w-]+@[0-9a-f]{40}$/u);
  assert.doesNotMatch(check, /upload-artifact|actions\/cache/u);
});

test('it changes the network of a hosted Mac only, and says little', async () => {
  const script = await read('scripts/desktop-nightly/network-check.mjs');
  const main = script.split('async function main() {')[1];
  assert.ok(
    main.indexOf("RUNNER_ENVIRONMENT !== 'github-hosted'") <
      main.indexOf('await use(')
  );
  assert.equal(script.match(/console\./gu).length, 4);
  assert.doesNotMatch(script, /inherit|process\.std(?:out|err)/u);
});
