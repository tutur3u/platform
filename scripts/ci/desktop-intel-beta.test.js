const assert = require('node:assert/strict');
const test = require('node:test');
const { lintSelfHostedWorkflows } = require('./self-hosted-policy');
const { readAllWorkflows } = require('./workflow-yaml-test-helper');

const file = 'desktop-intel-beta.yaml';
const workflow = readAllWorkflows(undefined, { raw: true })[file];
test('only the reviewed dispatch may build and verify the signed Intel app', async () => {
  assert.deepEqual(await lintSelfHostedWorkflows({ [file]: workflow }), []);
  const { admit, ...jobs } = workflow.jobs;
  assert(!Object.hasOwn(admit, 'if'));
  assert.match(
    admit.steps[0].env.ALLOWED,
    /github.actor == 'vhpx' && github.triggering_actor == 'vhpx'/u
  );
  assert.equal(jobs.approve.needs, 'admit');
  const steps = jobs.build.steps;
  const early = steps.findIndex((step) =>
    step.run?.includes('approval.test.mjs')
  );
  assert(
    early >= 0 &&
      early < steps.findIndex((step) => step.run?.includes('intel/service.sh'))
  );
  for (const job of Object.values(jobs)) {
    assert.doesNotMatch(job.if, /github\.sha/u);
    const checkout = job.steps.find((step) =>
      step.uses?.startsWith('actions/checkout@')
    );
    assert.equal(checkout.with.ref, '${{ inputs.expected_sha }}');
  }
  const compiler = workflow.jobs.build.steps.find(
    (step) => step.env?.INTEL_HEAD
  );
  assert.equal(compiler.env.INTEL_HEAD, '${{ inputs.expected_sha }}');
  const guard = workflow.jobs.approve.steps.findIndex((step) =>
    step.run?.includes('HEAD:$file')
  );
  const setup = workflow.jobs.approve.steps.findIndex((step) =>
    step.run?.includes('beta/node.sh')
  );
  assert(guard >= 0 && guard < setup);
  assert.equal(workflow.jobs.build.needs, 'approve');
  assert.equal(workflow.jobs.sign.name, 'Sign and notarize Intel Beta');
  assert.match(workflow.jobs.sign.if, /^inputs\.mode == 'sign' &&/u);
  assert.doesNotMatch(JSON.stringify(workflow.jobs.approve), /secrets\./u);
  const upload = workflow.jobs.build.steps.filter((step) =>
    step.uses?.startsWith('actions/upload-artifact@')
  );
  assert.equal(upload.length, 1);
  assert.equal(upload[0].if, "inputs.mode == 'sign'");
  assert.equal(workflow.jobs.build['runs-on'], 'macos-26-intel');
  assert.equal(workflow.jobs.verify['runs-on'], 'macos-26-intel');
  assert.equal(workflow.jobs.sign['runs-on'], 'macos-15');
  assert.doesNotMatch(JSON.stringify(workflow.jobs.build), /secrets\./u);
  assert.doesNotMatch(
    JSON.stringify(workflow.jobs.sign.steps),
    /journey\.mjs|bun install|openDragged/u
  );
  assert.doesNotMatch(
    JSON.stringify(workflow.jobs.verify),
    /APPLE_|MACOS_|CANARY_SIGNING/u
  );
  for (const change of [
    (job) => {
      job.on.push = {};
    },
    (job) => {
      job.jobs.build.environment = 'desktop-beta';
    },
    (job) => {
      job.jobs.verify.if = 'true';
    },
    (job) => {
      job.jobs.sign.steps.push({ run: 'open Tuturuuu.app' });
    },
    (job) => {
      job.jobs.build['runs-on'] = ['self-hosted', 'macos-26-intel'];
    },
    (job) => {
      job.permissions.contents = 'write';
    },
    (job) => {
      job.jobs.verify.steps.pop();
    },
  ]) {
    const candidate = structuredClone(workflow);
    change(candidate);
    assert((await lintSelfHostedWorkflows({ [file]: candidate })).length > 0);
  }
  assert((await lintSelfHostedWorkflows({ 'copy.yaml': workflow })).length > 0);
});

test('pull request root shards discover the Intel approval tests', () => {
  const files = require('../run-script-tests').discoverScriptTests();
  assert(
    files.includes('scripts/desktop-targets/intel/beta/approval.test.mjs')
  );
});

test('both launches require private Lumen chat and its own engine', () => {
  const { readFileSync } = require('node:fs');
  const { join } = require('node:path');
  const read = (file) =>
    readFileSync(
      join(__dirname, '../desktop-targets/intel/beta', file),
      'utf8'
    );
  const acceptance = read('acceptance.mjs');
  assert.doesNotMatch(acceptance, /['"]Go['"],\s*['"]Chat['"]/u);
  assert.match(
    acceptance,
    /closeOffer\(started\);\s*assert\(started\.hands\('menu', \.\.\.LUMEN_ITEM\)\);\s*assert\(\s*await until\(120, \(\) => running\(started\)\)/u
  );
  assert.match(
    acceptance,
    /NEWER\.field[^;]+;\s*assert\(\s*running\(started\)/u
  );
  for (const name of ['acceptance', 'persisted']) {
    const body = acceptance
      .split('export async function ' + name + '(')[1]
      .split('\n}')[0];
    assert(body.includes('await openPrivateChat(started);'));
  }
  assert.match(
    read('prepare-release.mjs'),
    /await makeStable\([^;]+;[^]*execFileSync\(\s*process\.execPath,[^]*'check-menu\.mjs'[^]*'install'/u
  );
});

test('real engine reporting requires the five model steps in the parent case', async () => {
  const { checkResults } =
    await import('../desktop-targets/intel/beta/real-results.mjs');
  const title = 'real engine: a cloud model for Chat moves no work of its own';
  const rows = [
    'no model so far',
    'another model of the same service',
    'only the model on this Mac is ever asked without a question',
    'off stays off until the person turns it on, and then without a model',
    'keys are used, renamed and removed',
  ].map((text, i) => '    ok ' + (i + 1) + ' - ' + text);
  const check = (children) => {
    const log = [];
    checkResults(
      [
        '# Subtest: ' + title,
        ...children,
        'ok 1 - ' + title,
        ...Array.from(
          { length: 10 },
          (_, i) => 'ok ' + (i + 2) + ' - real engine: case ' + i
        ),
      ].join('\n'),
      (line) => log.push(line)
    );
    assert.deepEqual(log.slice(-5), rows);
  };
  check(rows);
  for (const wrong of [
    rows.slice(1),
    [...rows, rows[0]],
    rows.map((line) => line + ' # SKIP'),
    rows.with(1, rows[0]),
  ]) {
    assert.throws(() => check(wrong), /five model steps/u);
  }
});

test('the prepared menu must lead to private chat before compilation', async () => {
  const { checkMenu } = await import('../desktop-targets/intel/beta/menu.mjs');
  const files = {
    'src/main/strings.ts': "go: 'Go', lumen: 'Lumen'",
    'src/main/menu.ts':
      "label: text.go, submenu: [{label: text.lumen, enabled, click: () => actions.open('lumen')}]",
    'src/main/main.ts': 'lumen: null,',
    'src/main/window.ts': "if (app === 'lumen') { return toOwnPage('/chat') }",
    'pages/src/ui/app/texts/chat.ts': "'chat.app.ask': 'Ask a question'",
    'pages/src/ui/routes/chat/composer.tsx': "aria-label={t('chat.app.ask')}",
  };
  const check = () =>
    checkMenu((file) => files[file], ['Go', 'Lumen'], '^Ask a question$');
  check();
  for (const [name, text] of Object.entries(files)) {
    files[name] = '';
    assert.throws(check);
    files[name] = text;
  }
  files['src/main/menu.ts'] = files['src/main/menu.ts'].replace(
    "open('lumen')",
    "open('chat')"
  );
  assert.throws(check);
});

test('the builder cannot inherit the signed journey mask through imports', () => {
  const { parse } = require('acorn');
  const { readFileSync, realpathSync } = require('node:fs');
  const { resolve, dirname } = require('node:path');
  const root = resolve(__dirname, '../desktop-targets/intel/beta');
  const mac = realpathSync(
    resolve(__dirname, '../desktop-canary/signed-use/mac.mjs')
  );
  function imports(entry) {
    const seen = new Set();
    function visit(file) {
      const path = realpathSync(file);
      if (seen.has(path)) return;
      seen.add(path);
      const tree = parse(readFileSync(path, 'utf8'), {
        ecmaVersion: 'latest',
        sourceType: 'module',
      });
      function walk(node) {
        if (!node || typeof node !== 'object') return;
        const spec =
          node.type === 'CallExpression' && node.callee.name === 'require'
            ? node.arguments[0]?.value
            : node.source?.value;
        if (typeof spec === 'string' && spec.startsWith('.'))
          visit(resolve(dirname(path), spec));
        for (const item of Object.values(node)) walk(item);
      }
      walk(tree);
    }
    visit(resolve(root, entry));
    return seen;
  }
  assert(!imports('prepare-release.mjs').has(mac));
  assert(imports('check-menu.mjs').has(mac));
});

test(
  'a shared app requires readable files, searchable folders and executable programs',
  { skip: process.platform === 'win32' },
  async (t) => {
    const { assertSharedAccess } =
      await import('../desktop-targets/intel/beta/access.mjs');
    const {
      mkdtempSync,
      mkdirSync,
      writeFileSync,
      chmodSync,
      rmSync,
    } = require('node:fs');
    const { join } = require('node:path');
    const { tmpdir } = require('node:os');
    const app = mkdtempSync(join(tmpdir(), 'intel-access-'));
    t.after(() => rmSync(app, { recursive: true, force: true }));
    const contents = join(app, 'Contents');
    const bin = join(contents, 'MacOS');
    const engine = join(bin, 'Tuturuuu');
    const database = join(contents, 'database.node');
    mkdirSync(bin, { recursive: true });
    writeFileSync(engine, '');
    writeFileSync(database, '');
    const modes = [
      [app, 0o755, 0o700],
      [contents, 0o755, 0o744],
      [bin, 0o755, 0o750],
      [engine, 0o755, 0o644],
      [engine, 0o755, 0o744],
      [database, 0o644, 0o600],
    ];
    for (const [path, good] of modes) chmodSync(path, good);
    assertSharedAccess(app);
    for (const [path, good, bad] of modes) {
      chmodSync(path, bad);
      assert.throws(
        () => assertSharedAccess(app),
        /Insufficient app permissions/u
      );
      chmodSync(path, good);
    }
  }
);

test('Intel reports masked diagnostics before stopping on failed or incomplete runs', async () => {
  const { reportEngine } =
    await import('../desktop-targets/intel/beta/report-engine.mjs');
  const fake = 'synthetic-value';
  const failure =
    '    not ok 1 - nested\n      error: token=' +
    fake +
    '\n      expected: 74\n      stack: /Users/person-a/app.ts:3';
  for (const [run, reason] of [
    [{ stdout: failure, status: 1 }, 'expected: 74'],
    [
      {
        stdout: '# Subtest: case\n    # Subtest: active',
        error: Object.assign(new Error('token=' + fake), { code: 'ETIMEDOUT' }),
        status: null,
      },
      'active',
    ],
    [{ stdout: '', status: 0 }, 'Missing real model test'],
  ]) {
    const lines = [];
    assert.throws(
      () => reportEngine(run, (line) => lines.push(line)),
      /Intel engine/u
    );
    assert(lines.some((line) => line.includes(reason)));
    assert(
      lines.every(
        (line) =>
          line.startsWith('[engine] ') &&
          !line.includes(fake) &&
          !line.includes('person-a')
      )
    );
  }
});
