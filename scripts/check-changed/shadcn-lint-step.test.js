const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { main } = require('../check-changed.js');
const { selectLocalChecks } = require('../ci/check-map.js');
const { passingTurbo } = require('./turbo-fixture.js');

const ROOT = path.resolve(__dirname, '../..');
const HEAD = 'a'.repeat(40);
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

function hookGit(file) {
  return (_command, args) => {
    if (args[0] === 'config') throw new Error('unset');
    if (args[0] === 'rev-parse') return HEAD;
    if (args[0] === 'status') return '';
    if (args[0] === 'merge-base') return 'b'.repeat(40);
    if (args[0] === 'diff') return `M\0${file}\0`;
    if (args[0] === 'ls-files') return '';
    if (args[0] === 'grep') return '';
    throw new Error(`Unexpected git args: ${args.join(' ')}`);
  };
}

function plannedShadcnStep(file) {
  const logs = [];
  const status = main(
    [
      '--base',
      'HEAD',
      '--no-ttr',
      '--dry-run',
      '--only',
      'shadcn-lint',
      '--files',
      file,
    ],
    {
      log: (line) => logs.push(line),
      guidanceAffected: () => false,
      selectAffected: () => ({ ok: false }),
    }
  );
  assert.equal(status, 0);
  return logs.find((line) => line.startsWith('  shadcn-lint:'));
}

function runDefaultPrePush(file, extra = {}) {
  const logs = [];
  const status = main(['--hook', '--no-ttr', '--files', file], {
    env: {},
    hostname: 'studio',
    stdin: `refs/heads/main ${HEAD} refs/heads/main ${'0'.repeat(40)}\n`,
    execFile: hookGit(file),
    log: (line) => logs.push(line),
    guidanceAffected: () => false,
    selectAffected: () => ({ ok: true, workspaces: [], tasks: [] }),
    ...extra,
  });
  return { status, logs };
}

test('check:changed runs the shadcn ratchet for a changed UI source', () => {
  assert.equal(
    plannedShadcnStep('packages/ui/src/components/ui/button.tsx'),
    '  shadcn-lint: node scripts/ci/shadcn-lint.mjs'
  );
});

test('default pre-push includes the shadcn ratchet for ratchet inputs and skips unrelated files', () => {
  for (const file of [
    'apps/web/src/app/layout.tsx',
    'packages/ui/src/components/ui/button.tsx',
    'apps/desktop/app/src/main/main.ts',
    'apps/desktop/app/pages/src/main.tsx',
    'scripts/ci/shadcn-lint.baseline.json',
    '.oxlintrc.shadcn.json',
  ]) {
    let seenSteps = [];
    const { status, logs } = runDefaultPrePush(file, {
      runChecks: (steps) => {
        seenSteps = steps;
        return [];
      },
    });
    assert.equal(status, 0, logs.join('\n'));
    const step = seenSteps.find((entry) => entry.id === 'shadcn-lint');
    assert.ok(step, `${file} must select shadcn-lint in default pre-push`);
    assert.deepEqual(step.args, ['scripts/ci/shadcn-lint.mjs']);
  }

  for (const file of [
    'apps/docs/build/development-tools/pre-push-checks.mdx',
    'apps/mobile/lib/main.dart',
    'apps/lumen/app/src/ui/main.tsx',
  ]) {
    let seenSteps = [];
    const { status, logs } = runDefaultPrePush(file, {
      runChecks: (steps) => {
        seenSteps = steps;
        return [];
      },
    });
    assert.equal(status, 0, logs.join('\n'));
    assert.equal(
      seenSteps.some((entry) => entry.id === 'shadcn-lint'),
      false,
      `${file} must not select shadcn-lint in default pre-push`
    );
  }
});

test('default pre-push blocks pushes when the shadcn ratchet reports a regression', (t) => {
  const file = 'apps/web/src/app/layout.tsx';
  const summaryDir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'shadcn-lint-step-')
  );
  t.after(() => fs.rmSync(summaryDir, { recursive: true, force: true }));
  const turbo = (args) => ({ command: 'turbo', args, env: {} });
  const calls = [];
  const fail = runDefaultPrePush(file, {
    turbo,
    spawn: (command, args) => {
      calls.push([command, ...args]);
      if (command === 'turbo')
        return passingTurbo(summaryDir, args, 'apps/web');
      if (args.includes('scripts/ci/shadcn-lint.mjs')) {
        return {
          status: 1,
          stdout: '',
          stderr: `${file}: shadcn/no-raw-colors 1 > 0. Use declared theme tokens.`,
        };
      }
      return { status: 0, stdout: '', stderr: '' };
    },
  });
  assert.equal(fail.status, 1);
  assert.ok(
    calls.some(
      ([command, script]) =>
        command === 'node' && script === 'scripts/ci/shadcn-lint.mjs'
    ),
    JSON.stringify(calls)
  );
  const output = fail.logs.join('\n');
  assert.match(output, /FAIL shadcn lint ratchet/);
  assert.match(output, /shadcn\/no-raw-colors 1 > 0/);
  assert.match(output, /bun lint:shadcn/);
  assert.match(output, /1 failed.*shadcn-lint/);

  const pass = runDefaultPrePush(file, {
    turbo,
    spawn: (command, args) =>
      command === 'turbo'
        ? passingTurbo(summaryDir, args, 'apps/web')
        : { status: 0, stdout: '', stderr: '' },
  });
  assert.equal(pass.status, 0, pass.logs.join('\n'));
});

test('every input of the shadcn ratchet selects it', () => {
  for (const file of [
    'apps/web/src/app/layout.tsx',
    'packages/ui/src/globals.css',
    'packages/ui/package.json',
    'package.json',
    'bun.lock',
    '.oxlintrc.shadcn.json',
    'scripts/ci/shadcn-lint.mjs',
    'apps/desktop/app/src/main/main.ts',
    'apps/desktop/app/pages/src/main.tsx',
    'scripts/ci/shadcn-lint.baseline.json',
  ]) {
    assert.ok(selectLocalChecks([file]).has('shadcn-lint'), file);
  }
});

test('changes the ratchet does not read leave it out', () => {
  for (const file of [
    'apps/docs/build/development-tools/pre-push-checks.mdx',
    'apps/mobile/lib/main.dart',
    'apps/tanstack-web/src/router.tsx',
    'apps/lumen/app/src/ui/main.tsx',
    'apps/backend/scripts/tool.js',
    '.github/workflows/oxc-check.yaml',
    'scripts/check-changed.js',
  ]) {
    assert.equal(selectLocalChecks([file]).has('shadcn-lint'), false, file);
  }
});

test('editing shadcn config or baseline selects the shadcn-lint unit test suite', () => {
  for (const file of [
    '.oxlintrc.shadcn.json',
    'scripts/ci/shadcn-lint.baseline.json',
  ]) {
    const logs = [];
    const status = main(
      ['--base', 'HEAD', '--no-ttr', '--dry-run', '--files', file],
      {
        log: (line) => logs.push(line),
        guidanceAffected: () => false,
        selectAffected: () => ({ ok: false }),
      }
    );
    assert.equal(status, 0, logs.join('\n'));
    assert.match(
      logs.join('\n'),
      /script-tests:.*scripts\/ci\/shadcn-lint\.test\.mjs/,
      file
    );
  }
});

test('the local step runs the same script as lint and the Oxc workflow', () => {
  const { scripts } = JSON.parse(read('package.json'));
  assert.equal(scripts['lint:shadcn'], 'node scripts/ci/shadcn-lint.mjs');
  assert.match(
    read('.github/workflows/oxc-check.yaml'),
    /run: bun run lint:shadcn\n/
  );
});
