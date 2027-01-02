import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { APPS, EMPTY_DAY, tileWords } from './steps.mjs';
import {
  judgeOff,
  LAST_SECONDS,
  OFF_SECONDS,
  wayBack,
  waysOut,
} from './offline.mjs';
import { judge, ROUNDS, wordOfJob } from './words.mjs';

// See the README: also with stand-ins, never where a person works.
const hostedOnly = {
  skip:
    process.env.GITHUB_ACTIONS === 'true' &&
    process.env.RUNNER_ENVIRONMENT === 'github-hosted' &&
    process.platform === 'darwin'
      ? false
      : 'Hosted Macs only',
};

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
  'offline.mjs',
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
  // The way back waits, and is seen to wait, before anything is cut. It ends
  // the app before the network returns.
  const order = [
    'offSince = performance.now()',
    "spawn('sudo'",
    'if (!isWaiting ||',
    "...ENABLE, service, 'off'",
  ].map((words) => mac.indexOf(words));
  assert.ok(order.every((at, index) => at > (order[index - 1] ?? 0)));
  assert.match(
    mac,
    /const back = wayBack\(\{ endApp: END_APP, enable: ENABLE\.join\(' '\) \}\);/u
  );
  const end = read('./end.mjs');
  assert.match(
    end,
    /await tries\(stopApps\);\n\s+const isOn = await connectionOn/u
  );
  assert.match(end, /if \(!areGone \|\| !isOn\) throw/u);
});

/**
 * Runs the way back with a made-up app and a made-up network. Both are named by
 * their whole path, so without their files nothing else is found instead.
 */
async function returns(t, { seconds, isAsked, isOld, found }) {
  const folder = mkdtempSync(join(tmpdir(), 'way-back-'));
  const [log, waits] = [join(folder, 'log'), join(folder, 'waits')];
  const tool = (name, text) => {
    const path = join(folder, name);
    writeFileSync(path, `#!/bin/sh\n${text}\n`, { mode: 0o755 });
    return `'${path}'`;
  };
  const endApp = tool(
    'end-app',
    `echo end >> '${log}'\n[ "$(grep -c end '${log}')" -le ${found} ]`
  );
  const enable = tool('network', `echo "$*" >> '${log}'`);
  if (isOld) writeFileSync(`${waits}-over`, '');
  const since = performance.now();
  const child = spawn(
    '/bin/sh',
    ['-c', wayBack({ endApp, enable, seconds }), waits, 'Wi-Fi', 'USB LAN'],
    { env: { PATH: '/usr/bin:/bin' }, stdio: 'ignore' }
  );
  const ended = once(child, 'exit');
  // Its shell ends before its files go, also after a failure.
  t.after(async () => {
    child.kill('SIGKILL');
    await ended;
    rmSync(folder, { recursive: true, force: true });
  });
  while (!existsSync(waits)) {
    assert.ok(performance.now() - since < 10_000, 'It never waited');
    await sleep(20);
  }
  assert.ok(!existsSync(log), 'Something was touched while it waited');
  if (isAsked) writeFileSync(`${waits}-over`, '');
  assert.deepEqual(await ended, [0, null]);
  const lines = readFileSync(log, 'utf8').trim().split('\n');
  assert.deepEqual(lines.slice(-2), ['Wi-Fi on', 'USB LAN on']);
  const tries = lines.slice(0, -2);
  for (const line of tries) assert.equal(line, 'end');
  return {
    tries: tries.length,
    seconds: (performance.now() - since) / 1000,
  };
}

test(
  'the network comes back only after the app, by itself or when it may',
  hostedOnly,
  async (t) => {
    const [asked, alone, old, stuck] = await Promise.all([
      returns(t, { seconds: 60, isAsked: true, found: 0 }),
      returns(t, { seconds: 3, found: 2 }),
      // A word of an earlier time does not count.
      returns(t, { seconds: 3, isOld: true, found: 0 }),
      returns(t, { seconds: 1, found: 99 }),
    ]);
    assert.ok(asked.seconds < 30);
    assert.ok(alone.seconds >= 3 && old.seconds >= 3);
    assert.deepEqual(
      [asked, alone, old, stuck].map(({ tries }) => tries),
      [1, 3, 1, 10]
    );
    const usual = wayBack({ endApp: 'false', enable: 'false' });
    assert.ok(usual.includes(`-lt ${OFF_SECONDS} ]`));
  }
);

// Two words for programs that end others by name. These patterns don't match
// themselves, so this file can be looked at as well.
const BY_NAME = /\bp[k]ill\b|\bkill[a]ll\b/u;
const GUARD = /RUNNER_ENVIRONMENT !== 'github-hosted'/u;

test('only listed scripts for hosted Macs have a command that ends programs by name', () => {
  const scripts = new URL('../../', import.meta.url);
  const found = readdirSync(scripts)
    .filter((name) => /^desktop-/u.test(name))
    .flatMap((name) =>
      readdirSync(new URL(name, scripts), { recursive: true })
        .filter((path) => /\.(?:mjs|js|ts|sh|swift)$/u.test(path))
        .map((path) => `${name}/${path}`)
    )
    .filter((path) =>
      BY_NAME.test(readFileSync(new URL(path, scripts), 'utf8'))
    )
    .toSorted();
  assert.deepEqual(found, [
    'desktop-canary-update/feed.mjs',
    'desktop-canary/signed-use/mac.mjs',
    'desktop-nightly/lumen-check.mjs',
    'desktop-nightly/offline-check.mjs',
    'desktop-nightly/planner-check.mjs',
    'desktop-stable/address.mjs',
  ]);
  for (const path of found) {
    const text = readFileSync(new URL(path, scripts), 'utf8');
    const guard = text.search(GUARD);
    // These have no guard of their own. They need the commands of `mac.mjs`.
    if (/\/(?:address|feed)\.mjs$/u.test(path))
      assert.match(text, /from '\.\.\/desktop-canary\/signed-use\/mac\.mjs'/u);
    else assert.ok(guard > 0 && guard < text.search(BY_NAME), path);
  }
});

test(
  'the commands of a hosted Mac do not load anywhere else',
  hostedOnly,
  () => {
    const hosted = {
      GITHUB_ACTIONS: 'true',
      RUNNER_ENVIRONMENT: 'github-hosted',
    };
    const person = [
      {},
      { GITHUB_ACTIONS: 'true' },
      { RUNNER_ENVIRONMENT: 'github-hosted' },
      { ...hosted, RUNNER_ENVIRONMENT: 'self-hosted' },
    ];
    for (const path of ['./mac.mjs', '../../desktop-stable/address.mjs'])
      for (const env of person) {
        const { href } = new URL(path, import.meta.url);
        const code = `await import(${JSON.stringify(href)})`;
        const { status, stderr } = spawnSync(
          process.execPath,
          ['--input-type=module', '-e', code],
          { encoding: 'utf8', env: { PATH: '/usr/bin:/bin', ...env } }
        );
        assert.equal(status, 1);
        assert.match(stderr, /Error: Hosted Macs only/u);
      }
  }
);

test('without a network needs three proofs that agree, and enough time', () => {
  // As netstat of macOS 26 writes them.
  const head = 'Destination Gateway Flags Netif Expire\n';
  const own = 'default      fe80::%utun0      UGcIg      utun0\n';
  const none = { inet: `${head}127 127.0.0.1 UCS lo0\n`, inet6: head + own };
  const facts = {
    seconds: 100,
    tables: none,
    path: 'unsatisfied',
    isReached: false,
  };
  assert.equal(judgeOff(facts), 'off');
  assert.equal(judgeOff({ ...facts, isReached: true }), 'on');
  assert.equal(judgeOff({ ...facts, path: 'satisfied' }), 'on');
  for (const path of ['unknown', 'no answer', '', undefined])
    assert.equal(judgeOff({ ...facts, path }), 'unclear');
  for (const seconds of [LAST_SECONDS, OFF_SECONDS, 420, -1, Number.NaN])
    assert.equal(judgeOff({ ...facts, seconds }), 'late');
  assert.ok(LAST_SECONDS < OFF_SECONDS);

  // A way out is back, and the request failed because a look-up is slow.
  for (const line of [
    'default fe80::1%en0 UGcg en0',
    // A tunnel for everything, not for itself only.
    'default fe80::%utun0 UGcg utun0',
    // Another interface than the one that it names.
    'default fe80::%utun0 UGcIg utun1',
    'default fe80::%utun0 UGcIg en0',
    'default fe80::%utun1 UGcIg utun10',
    // A real address behind a tunnel, and one without flags.
    'default fe80::1%utun0 UGcIg utun0',
    'default fd00::1 UGcIg utun0',
    'default fe80::%utun0 utun0',
    'default link#7 UCSIg utun0',
    'default',
  ]) {
    const inet6 = `${none.inet6}${line}\n`;
    assert.equal(
      judgeOff({ ...facts, tables: { ...none, inet6 } }),
      'unclear',
      line
    );
  }
  // For IPv4 no line is one of macOS's own.
  for (const line of ['default 192.168.64.1 UGScg en0', own.trim()]) {
    const inet = `${none.inet}${line}\n`;
    assert.equal(judgeOff({ ...facts, tables: { ...none, inet } }), 'unclear');
  }
  // A table that was not read is not an empty one.
  for (const kind of ['inet', 'inet6'])
    assert.equal(
      judgeOff({ ...facts, tables: { ...none, [kind]: '' } }),
      'unclear'
    );
  assert.equal(waysOut(none).length, 0);

  // At the restart and after the last thing that is read.
  const use = read('./use.mjs').split('async function keeps(')[1];
  const at = (words) => use.indexOf(words);
  assert.ok(at("'network off at the restart', assertOff") > 0);
  assert.ok(at("'network off at the restart'") < at("'second start'"));
  assert.ok(at("'network still off', assertOff") > at("'after-the-restart'"));
  assert.match(
    read('./mac.mjs'),
    /if \(state !== 'off'\)\n\s+throw new Stop\(NOT_TESTED/u
  );
});

test('what could not be read never counts as fine', () => {
  const mac = read('./mac.mjs');
  assert.doesNotMatch(mac + read('./end.mjs'), /existsSync/u);
  assert.match(
    mac,
    /if \(error\?\.code === 'ENOENT'\) return false;\n\s+throw error;/u
  );
  assert.match(mac, /Number\(pid\) === process\.pid\)\)\n\s+throw new Stop/u);
  assert.match(
    mac,
    /if \(!chains\.list\.length \|\| chains\.first\.length !== 1\)\n\s+throw/u
  );
  const removes = mac.split('function removeKeychain()')[1].split('\n}\n')[0];
  assert.doesNotMatch(removes, /works\(/u);
  const hands = read('../../desktop-nightly/hands.swift');
  const prompts = hands.split('words[0] == "prompts"')[1].split('\n}\n')[0];
  assert.match(prompts, /!open\.isEmpty else \{ end\("no list", 1\) \}/u);
  assert.match(prompts, /else \{ end\("a window without a name", 1\) \}/u);
});

test('an empty day is found on both pages of Home, in the words of the app', () => {
  const app = '../../../apps/desktop/app/';
  for (const [file, line] of [
    ['src/page/text.ts', /^ {2}nothingToday: '([^']+)'/mu],
    ['pages/src/ui/app/texts/own-home.ts', /^ {2}'ownHome\.free': '([^']+)'/mu],
  ])
    assert.match(line.exec(read(app + file))[1], new RegExp(EMPTY_DAY, 'u'));
  assert.doesNotMatch(
    'Nothing planned in the next 7 days.',
    new RegExp(EMPTY_DAY, 'u')
  );
});

test('a page that was not read as a whole never counts as empty', () => {
  const hands = read('../../desktop-nightly/hands.swift');
  const whole = hands.split('\nfunc whole(')[1].split('\n}\n')[0];
  // Only these two answers of macOS mean that there is nothing.
  assert.deepEqual(whole.match(/case [^:]+: return nil/gu), [
    'case .noValue, .attributeUnsupported: return nil',
  ]);
  assert.match(whole, /default: isRead = false; return nil/u);
  assert.match(whole, /if at >= 20000 \{ return nil \}/u);
  assert.match(whole, /if !isRead \{ return nil \}/u);
  const only = hands.split('case "only" where')[1].split('\ncase ')[0];
  assert.match(only, /if let texts = whole\(app\)/u);
  assert.ok(only.indexOf('"both", 3') < only.indexOf('"only", 0'));
  assert.match(only, /end\("unclear", 1\)$/u);
  const mac = read('./mac.mjs').split('  hasOnly(')[1].split('\n  }\n')[0];
  assert.match(
    mac,
    /status === 0 && stdout\.trim\(\) === 'only'\) return true/u
  );
  assert.match(mac, /throw new Stop\(NOT_TESTED, [^)]+\);$/u);
  assert.match(
    read('./use.mjs'),
    /hasOnly\(EMPTY_DAY, '\^Start on this Mac\$'\)/u
  );
});

test('a step with a secret keeps no error, address or picture', () => {
  assert.match(
    read('./open.mjs'),
    /await step\(`archive \$\{mode\}`, MODES\[mode\], \{ isSecret: true \}\);/u
  );
  assert.doesNotMatch(
    read('./open.mjs'),
    /\bnote\(|picture\(|Stop\([^)]*\$\{error/u
  );
  const secret = read('./mac.mjs')
    .split('if (isSecret) {')[1]
    .split('} else')[0];
  assert.doesNotMatch(secret, /stack|picture/u);
  assert.match(
    secret,
    /error instanceof Stop \? error\.message : 'unexpected'/u
  );
  assert.match(workflow, /^run-name: Signed Canary in use$/mu);
  const ran = verdict(
    { ROUND: 'made\nup', WORDS: '{}', USE: 'success', ATTEMPT: '1' },
    'run'
  );
  assert.equal(ran.status, 1);
  assert.match(ran.stdout, /^Round "unknown": NOT GREEN$/mu);
  assert.doesNotMatch(ran.stdout, /made/u);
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

test('the words of a tile find the tile alone', () => {
  const app = (path) => read(`../../../apps/desktop/app/${path}`);
  const lines = app('src/shared/apps/tile-info.ts');
  for (const [part, { name }] of Object.entries(APPS)) {
    const words = new RegExp(tileWords(name), 'u');
    const [, line] = lines.match(
      new RegExp(`^  ${part}: both\\('([^']+)'`, 'mu')
    );
    assert.match(`${name} ${line}`, words);
    // The search with its text, the mark, the pin and another app.
    for (const other of [
      name,
      `${name} · Offline and online.`,
      `Pin ${name} to the bar`,
      `My ${name} ${line}`,
    ])
      assert.doesNotMatch(other, words);
  }
});

test('a tile is clicked, because the app opens none without a click', () => {
  const app = (path) => read(`../../../apps/desktop/app/${path}`);
  const [, after] = app('src/shared/apps/calls.ts').match(
    /AFTER_A_CLICK: readonly AppsCall\[\] = \[([^\]]+)\]/u
  );
  assert.match(after, /'openHere'/u);
  assert.ok(
    app('pages/src/ui/app/texts/apps.ts').includes(
      "'apps.search': 'Find an app'"
    )
  );
  const [, body] = read('./mac.mjs')
    .split('  async openApp(name) {')[1]
    .match(/^([\s\S]+?)\n {2}\}\n/u);
  assert.deepEqual(
    [...body.matchAll(/this\.hands\('(\w+)'/gu)].map(([, verb]) => verb),
    ['menu', 'click', 'front', 'click']
  );
  assert.match(read('./use.mjs'), /await started\.openApp\(name\);/u);
});

test('the control reads the first text alone in its field', () => {
  const { both, lost, last } = APPS.forms;
  const first = 'first words 123';
  const [[, whole]] = both;
  assert.match(first + last, new RegExp(whole, 'u'));
  assert.doesNotMatch(first, new RegExp(whole, 'u'));
  assert.deepEqual(
    lost.map(([verb]) => verb),
    ['click', 'focus']
  );
  assert.equal(lost[0][1], '^Description$');
  const alone = new RegExp(lost[1][1], 'u');
  assert.match(first, alone);
  for (const other of [
    '',
    first + last,
    first + last.slice(0, 5),
    `${first} x`,
  ])
    assert.doesNotMatch(other, alone);
  // It counts only if the app had the last text and was really killed.
  const use = read('./use.mjs');
  assert.match(
    use,
    /if \(isControl\)\n\s+need\(arrived === 'true', NOT_TESTED/u
  );
  const hands = read('../../desktop-nightly/hands.swift');
  assert.match(
    hands,
    /kill\(pid, SIGKILL\) != 0 \{ end\("not killed", 1\) \}/u
  );
  assert.match(hands, /hasArrived = focused\(app\) == before \+ words\[2\]/u);
});
