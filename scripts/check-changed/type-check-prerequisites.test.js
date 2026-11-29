const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { selectSteps } = require('../check-changed.js');
const { planChecks } = require('./plan.js');
const { runTypeCheck } = require('./run-checks.js');

const handlers = ['calendar', 'mail'];

function typeSteps(files, affectedWorkspaces = [], context = {}) {
  const plan = planChecks(
    files.map((file) => ({ status: 'M', file })),
    {
      exists: () => false,
      hasVitest: () => false,
      affectedWorkspaces,
      ...context,
    }
  );
  return selectSteps(plan.steps, ['type-check'], []);
}

test('every app that type-checks generated Cloudflare declarations has a prerequisite', () => {
  const root = path.resolve(__dirname, '../..');
  const exists = (file) => fs.existsSync(path.join(root, file));
  const readSource = (file) => fs.readFileSync(path.join(root, file), 'utf8');
  const workers = fs
    .readdirSync(path.join(root, 'apps'))
    .map((app) => `apps/${app}`)
    .filter((app) => exists(`${app}/cloudflare.config.ts`))
    .filter((app) =>
      JSON.parse(readSource(`${app}/package.json`)).scripts?.[
        'type-check'
      ]?.includes('cf workers types')
    );
  assert.ok(workers.includes('apps/cron-control'));
  assert.ok(workers.includes('apps/deploy-coordinator'));
  const steps = typeSteps(
    workers.map((app) => `${app}/package.json`),
    [],
    { exists, readSource }
  );
  assert.equal(steps.length, workers.length);
  for (const {
    typeCheck: { workspace, prerequisite },
  } of steps) {
    const { include } = JSON.parse(readSource(`${workspace}/tsconfig.json`));
    if (!include?.includes('.cloudflare/types/index.d.ts')) {
      assert.equal(prerequisite, undefined, workspace);
      continue;
    }
    assert.equal(
      prerequisite?.artifact,
      '.cloudflare/types/index.d.ts',
      workspace
    );
    assert.deepEqual(
      [prerequisite.command, ...prerequisite.args],
      ['bun', 'run', 'cf', 'workers', 'types'],
      workspace
    );
  }
});

test('only selected type-checks carry the corresponding local generator', () => {
  const apps = [...handlers, 'roadmap', 'web'];
  const steps = typeSteps(
    apps.map((app) => `apps/${app}/package.json`),
    ['apps/gateway']
  );
  const byApp = new Map(
    steps.map(({ typeCheck }) => [typeCheck.workspace, typeCheck.prerequisite])
  );
  assert.equal(byApp.size, 5);
  for (const app of handlers) {
    const step = byApp.get(`apps/${app}`);
    assert.equal(step.artifact, '.typecheck/app/src/runtime/handler.d.ts');
    assert.deepEqual(
      [step.command, ...step.args],
      ['bun', 'run', 'type-check:boundary']
    );
  }
  const roadmap = byApp.get('apps/roadmap');
  assert.equal(roadmap.artifact, 'src/routeTree.gen.ts');
  assert.deepEqual(
    [roadmap.command, ...roadmap.args],
    ['node', 'scripts/generate-route-tree.cjs']
  );
  assert.equal(byApp.get('apps/web'), undefined);
  assert.equal(byApp.get('apps/gateway'), undefined);
  assert.equal(typeSteps(['apps/web/package.json']).length, 1);
  assert.deepEqual(selectSteps(steps, ['oxc'], []), []);
});

function fixture(t, projects) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'check-changed-typegen-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const workspace = 'apps/calendar';
  const cwd = path.join(root, workspace);
  fs.mkdirSync(cwd, { recursive: true });
  fs.writeFileSync(
    path.join(cwd, 'package.json'),
    JSON.stringify({
      scripts: {
        'type-check': projects
          .map((project) => `tsc -p ${project}`)
          .join(' && '),
      },
    })
  );
  for (const project of projects)
    fs.writeFileSync(path.join(cwd, project), '{}');
  const [step] = typeSteps([`${workspace}/package.json`]);
  const artifact = path.join(cwd, step.typeCheck.prerequisite.artifact);
  const context = {
    root,
    checker: 'auto',
    checkers: { tsc: ['tsc'] },
    missing: new Map(),
    changedFiles: new Set(),
    ttr: ['ttr', 'resources', 'run', '--'],
  };
  return { root, cwd, step, artifact, context };
}

test('the boundary emits before no-emit checks for missing and stale artifacts', (t) => {
  const { root, cwd, step, artifact, context } = fixture(t, [
    'tsconfig.json',
    'tsconfig.worker.json',
  ]);
  const invocations = [];
  context.spawn = (command, args, options) => {
    invocations.push([command, args, options.cwd]);
    if (command === 'ttr') {
      fs.mkdirSync(path.dirname(artifact), { recursive: true });
      fs.writeFileSync(artifact, 'current');
    } else {
      assert.equal(fs.readFileSync(artifact, 'utf8'), 'current');
      assert.ok(args.includes('--noEmit'));
    }
    return { status: 0 };
  };

  for (const stale of [false, true]) {
    if (stale) fs.writeFileSync(artifact, 'stale');
    invocations.length = 0;
    assert.equal(runTypeCheck(step, context).status, 'pass');
    assert.equal(invocations.length, 3);
    assert.deepEqual(invocations[0], [
      'ttr',
      ['resources', 'run', '--', 'bun', 'run', 'type-check:boundary'],
      cwd,
    ]);
    assert.deepEqual(
      invocations
        .slice(1)
        .map(([command, args, cwd]) => [command, args.slice(0, 2), cwd]),
      [
        ['tsc', ['-p', 'apps/calendar/tsconfig.json'], root],
        ['tsc', ['-p', 'apps/calendar/tsconfig.worker.json'], root],
      ]
    );
  }
});

test('failed generation or a missing output stops before tsc with a remedy', (t) => {
  const { step, context } = fixture(t, ['tsconfig.worker.json']);
  for (const status of [1, 0]) {
    context.spawn = (command) => {
      assert.equal(command, 'ttr');
      return { status, stderr: status ? 'generator failed' : '' };
    };
    const result = runTypeCheck(step, context);
    assert.equal(result.status, 'fail');
    assert.match(
      result.detail,
      /apps\/calendar\/\.typecheck\/app\/src\/runtime\/handler\.d\.ts/
    );
    assert.match(
      result.detail,
      /Run `bun run type-check:boundary` in apps\/calendar/
    );
    assert.equal(result.output, status ? 'generator failed' : '');
  }
});

test('an app-only type-check does not run the worker boundary generator', (t) => {
  const { step, context } = fixture(t, ['tsconfig.json']);
  context.spawn = (command) => {
    assert.equal(command, 'tsc');
    return { status: 0 };
  };
  assert.equal(runTypeCheck(step, context).status, 'pass');
});
