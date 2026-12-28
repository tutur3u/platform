import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { APPS } from './steps.mjs';
import { judge, ROUNDS, wordOfJob } from './words.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const workflow = read(
  '../../../.github/workflows/desktop-canary-signed-use.yaml'
);
const made = JSON.parse(read('./made-up-results.json'));
const jobOf = (name) =>
  workflow.split(`\n  ${name}:\n`)[1].split(/\n {2}(?=[\w#])/u)[0];
const stepsOf = (job) => job.split(/\n {6}- /u).slice(1);
const SCRIPTS = [
  'customer.mjs',
  'end.mjs',
  'mac.mjs',
  'open.mjs',
  'steps.mjs',
  'use.mjs',
  'verdict.mjs',
  'words.mjs',
];

function verdict(env, ...args) {
  const file = new URL('./verdict.mjs', import.meta.url).pathname;
  return spawnSync(process.execPath, [file, ...args], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, ...env },
  });
}

for (const [name, one] of Object.entries(made))
  test(`made-up result: ${name}`, () => {
    const { round, words, customer, result, attempt = '1' } = one;
    const { isGreen, ...expected } = one.expect;
    const results = round === 'rest' ? [result, result] : [result];
    const judged = judge({
      round,
      words: { ...words, customer },
      results,
      attempt,
    });
    assert.equal(judged.isGreen, isGreen);
    for (const [part, word] of Object.entries(expected))
      assert.equal(judged.lines.find((line) => line.part === part).word, word);
    // The same through the program that the workflow starts.
    const ran = verdict(
      {
        ROUND: round,
        WORDS: JSON.stringify(words),
        CUSTOMER: customer ?? '',
        USE: result,
        CUSTOMER_JOB: result,
        ATTEMPT: attempt,
      },
      'run'
    );
    assert.equal(ran.status, isGreen ? 0 : 1);
    assert.equal(/: GREEN\n/u.test(ran.stdout.split('- ')[0]), isGreen);
    assert.match(ran.stdout, /^- wiki: not tried\./mu);
  });

test('a job is green only after the network, the lock and the clean-up', () => {
  const good = Array(4).fill('success');
  assert.equal(wordOfJob('forms', 'GREEN', good), 'GREEN');
  assert.equal(wordOfJob('control', 'LOSS SEEN', good), 'LOSS SEEN');
  assert.equal(wordOfJob('control', 'GREEN', good), 'NOT TESTED');
  assert.equal(wordOfJob('forms', 'LOSS SEEN', good), 'NOT TESTED');
  for (const at of good.keys())
    for (const outcome of ['failure', 'cancelled', 'skipped', '', undefined])
      assert.equal(
        wordOfJob('forms', 'GREEN', good.with(at, outcome)),
        'NOT TESTED'
      );
  assert.equal(wordOfJob('forms', 'GREEN', []), 'NOT TESTED');
  assert.equal(wordOfJob('forms', 'RED', good.with(1, 'failure')), 'RED');
});

test('the job fails with its word unless it is good', () => {
  const folder = mkdtempSync(join(tmpdir(), 'signed-use-'));
  try {
    const run = (written, network = 'success') => {
      const output = join(folder, 'output');
      writeFileSync(output, '');
      rmSync(join(folder, 'signed-use-word'), { force: true });
      if (written) writeFileSync(join(folder, 'signed-use-word'), written);
      const { status, stdout } = verdict(
        {
          RUNNER_TEMP: folder,
          GITHUB_OUTPUT: output,
          USED: 'success',
          NETWORK: network,
          SEALED: 'success',
          GONE: 'success',
        },
        'job',
        'forms'
      );
      return [status, stdout, readFileSync(output, 'utf8')];
    };
    assert.deepEqual(run('GREEN'), [0, 'forms: GREEN\n', 'forms=GREEN\n']);
    const not = [1, 'forms: NOT TESTED\n', 'forms=NOT TESTED\n'];
    assert.deepEqual(run('NOT TESTED'), not);
    assert.deepEqual(run(''), not);
    assert.deepEqual(run('GREEN', 'failure'), not);
    assert.deepEqual(run('RED'), [1, 'forms: RED\n', 'forms=RED\n']);
  } finally {
    rmSync(folder, { force: true, recursive: true });
  }
});

test('it starts by hand, from protected main and only once', () => {
  const on = workflow.split('\non:\n')[1].split('\npermissions:')[0];
  assert.deepEqual(on.match(/^ {2}\w+/gmu), ['  workflow_dispatch']);
  assert.match(workflow, /^permissions:\n {2}contents: read\n\n/mu);
  assert.equal(workflow.match(/permissions:/gu).length, 1);
  for (const name of ['use', 'customer']) {
    const condition = jobOf(name).match(/^ {4}if: (.+)$/mu)[1];
    for (const part of [
      "github.repository == 'tutur3u/platform'",
      "github.event_name == 'workflow_dispatch'",
      "github.ref == 'refs/heads/main'",
      'github.ref_protected',
      'github.run_attempt == 1',
      'github.sha == inputs.main_sha',
    ])
      assert.ok(condition.split(' && ').includes(part), `${name}: ${part}`);
    assert.doesNotMatch(condition, /\|\|/u);
  }
  assert.match(jobOf('verdict'), /^ {4}if: always\(\)$/mu);
  assert.doesNotMatch(workflow, /continue-on-error|gh run|rerun/u);
  for (const [, reference] of workflow.matchAll(/uses: (\S+)/gu))
    assert.match(reference, /^actions\/[\w-]+@[0-9a-f]{40}$/u);
  assert.equal(
    workflow.split('persist-credentials: false').length,
    workflow.split('actions/checkout@').length
  );
  // What a person types never becomes a part of a command.
  for (const [, command] of workflow.matchAll(/^ +run: (.+)$/gmu))
    assert.doesNotMatch(command, /\$\{\{/u);
});

test('only the step that opens the archive has the key', () => {
  assert.equal(workflow.match(/secrets\./gu).length, 2);
  assert.equal(workflow.match(/environment:/gu).length, 1);
  const steps = stepsOf(jobOf('use'));
  const having = (secret) =>
    steps.filter((one) => one.includes(`secrets.${secret} }}`));
  const [opens, ...others] = having('CANARY_CHECK_AGE_KEY');
  assert.equal(others.length, 0);
  assert.match(opens, /open\.mjs open$/mu);
  const [gets, ...more] = having('CANARY_CHECK_APP_URL');
  assert.equal(more.length, 0);
  assert.match(gets, /open\.mjs fetch$/mu);
  assert.doesNotMatch(jobOf('customer'), /secrets\.|environment:/u);
  assert.doesNotMatch(jobOf('verdict'), /secrets\.|environment:/u);

  // The key goes from its variable into the input of age, and nowhere else.
  const using = SCRIPTS.filter((name) => /AGE_KEY/u.test(read(`./${name}`)));
  assert.deepEqual(using, ['open.mjs']);
  const open = read('./open.mjs');
  assert.equal(open.match(/AGE_KEY/gu).length, 2);
  assert.match(open, /delete E\.CANARY_CHECK_AGE_KEY;/u);
  const body = open.split('\n  open() {')[1].split('\n  },')[0];
  assert.equal(body.match(/\bkey\b(?!')/gu).length >= 3, true);
  assert.match(body, /runWith\(\n\s+`\$\{key\}\\n`,\n\s+PATHS\.age,/u);
  assert.doesNotMatch(body, /note\(|console|writeFile/u);
  // Commands never get the variables of a job.
  const mac = read('./mac.mjs');
  assert.doesNotMatch(
    mac,
    /env: (?:process\.env|E)\b|\.\.\.(?:process\.env|E)\b/u
  );
  assert.match(mac, /const LIMITS = \{\n {2}encoding: 'utf8',\n {2}env,/u);
});

test('nothing leaves the Mac unlocked, or without the network', () => {
  for (const name of ['use', 'customer']) {
    const steps = stepsOf(jobOf(name));
    const at = (words) => {
      const found = steps.findIndex((one) => one.includes(words));
      assert.ok(found >= 0, words);
      return found;
    };
    const order = ['end.mjs network', 'end.mjs seal', 'upload-artifact@'];
    const places = [...order, 'end.mjs remove', 'verdict.mjs job'].map(at);
    assert.deepEqual(
      places,
      places.toSorted((a, b) => a - b)
    );
    const [network, seal, upload, remove, word] = places.map((i) => steps[i]);
    for (const one of [network, remove, word])
      assert.match(one, /^ +if: always\(\)$/mu);
    assert.match(
      seal,
      /^ +if: always\(\) && steps\.network\.outcome == 'success'$/mu
    );
    assert.match(
      upload,
      /^ +if: always\(\) && steps\.seal\.outcome == 'success'$/mu
    );
    assert.match(upload, /path: \$\{\{ runner\.temp \}\}\/\S+\.tar\.age$/mu);
    assert.match(upload, /^ +retention-days: 1$/mu);
  }
  assert.equal(workflow.match(/upload-artifact@/gu).length, 2);
  const mac = read('./mac.mjs');
  const back = mac.indexOf('sleep ${OFF_SECONDS}; for one; do');
  assert.ok(back > 0 && back < mac.indexOf("...ENABLE, service, 'off'"));
});

test('the public log gets names of steps and fixed words only', () => {
  const said = SCRIPTS.flatMap(
    (name) => read(`./${name}`).match(/console\.[^;]+;/gu) ?? []
  );
  assert.deepEqual(
    said.toSorted(),
    [
      "console.log('PASS end');",
      "console.log('PASS end');",
      "console.log('There is no result');",
      'console.log(`${part}: ${word}`);',
      "console.log(`${word === RED ? 'FAIL' : word} ${name}`);",
      'console.log(`FAIL ${mode}`);',
      'console.log(`PASS ${mode}`);',
      'console.log(`PASS ${name}`);',
      'console.log(text);',
    ].toSorted()
  );
  for (const name of SCRIPTS) {
    const text = read(`./${name}`);
    assert.doesNotMatch(text, /'inherit'|process\.std(?:out|err)/u, name);
    // Without this, Node prints what a failed command said.
    for (const [call] of text.matchAll(/execFileSync\((?!command)[^;]+;/gu))
      assert.match(call, /stdio: 'ignore'/u);
  }
  for (const [call] of read('./mac.mjs').matchAll(/execFileSync\(c[^;]+;/gu))
    assert.match(call, /stdio: 'pipe'/u);
});

test('each part of a round has a job, steps and an output', () => {
  const use = jobOf('use');
  const lists = [...use.matchAll(/'(\[.+?\])'/gu)].map(([, one]) =>
    JSON.parse(one)
  );
  assert.deepEqual(lists, [
    ROUNDS.first,
    ROUNDS.rest.filter((part) => part !== 'customer'),
  ]);
  for (const parts of lists) {
    assert.ok(parts.includes('control'));
    for (const part of parts) {
      assert.ok(use.includes(`${part}: \${{ steps.word.outputs.${part} }}`));
      assert.ok(part === 'install' || part === 'control' || APPS[part]);
    }
  }
  const verbs = new Set(
    Object.values(APPS)
      .flatMap(({ write, find, both }) => [...write, ...find, ...both])
      .map(([verb]) => verb)
  );
  const table = read('./use.mjs').split('const VERBS = {')[1].split('\n};')[0];
  for (const verb of verbs)
    assert.match(table, new RegExp(`^  (?:async )?${verb}(?::|\\()`, 'mu'));
});

test('the control accepts a loss and never the whole text', () => {
  const { both, lost, last } = APPS.forms;
  const first = 'first words 123';
  const [[, whole]] = both;
  assert.match(first + last, new RegExp(whole, 'u'));
  assert.doesNotMatch(first + last, new RegExp(lost, 'u'));
  assert.match(first, new RegExp(lost, 'u'));
  assert.match(first + last.slice(0, 5), new RegExp(lost, 'u'));
  assert.doesNotMatch(first, new RegExp(whole, 'u'));
  assert.doesNotMatch('', new RegExp(lost, 'u'));
});
