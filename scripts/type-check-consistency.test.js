const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { parseDryJson } = require('./check-changed/affected');

const repoRoot = path.resolve(__dirname, '..');
const expectedTypeScriptVersion = '7.0.2';
const expectedNativePreviewVersion = '7.0.0-dev.20260707.2';

function readJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(repoRoot, relativePath), 'utf8'));
}

function getWorkspacePackageJsonPaths() {
  return ['apps', 'packages'].flatMap((workspaceDir) => {
    const absoluteWorkspaceDir = path.join(repoRoot, workspaceDir);

    return fs
      .readdirSync(absoluteWorkspaceDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.join(workspaceDir, entry.name, 'package.json'))
      .filter((relativePath) =>
        fs.existsSync(path.join(repoRoot, relativePath))
      );
  });
}

function hasNextBuild(scripts, includeLegacy = true) {
  return (includeLegacy ? ['build', 'build:legacy'] : ['build']).some((name) =>
    /\bnext\s+build\b/.test(scripts[name] ?? '')
  );
}

test('compiler eligibility covers the primary and legacy Next build scripts', () => {
  assert.equal(hasNextBuild({ build: 'next build' }), true);
  assert.equal(
    hasNextBuild({ 'build:legacy': 'next build --turbopack' }),
    true
  );
  assert.equal(hasNextBuild({ build: 'vp build' }), false);
});

// Mail and Playground retain legacy scripts for reference. Their primary
// build contracts do not invoke those scripts.
function getNextBuildPackageJsonPaths() {
  return getWorkspacePackageJsonPaths().filter((packageJsonPath) =>
    hasNextBuild(
      readJson(packageJsonPath).scripts ?? {},
      !['apps/mail/package.json', 'apps/playground/package.json'].includes(
        packageJsonPath
      )
    )
  );
}

test('type-check turbo task invalidates on root dependency/runtime changes', () => {
  const turboConfig = readJson('turbo.json');

  assert.equal(turboConfig.tasks['type-check'].cache, undefined);
  assert.ok(turboConfig.tasks['type-check'].inputs.includes('bun.lock'));
  assert.ok(turboConfig.tasks['type-check'].inputs.includes('package.json'));
});

test('type-check graph runs compiler checks without building apps', () => {
  const stdout = execFileSync(
    path.join(repoRoot, 'node_modules', '.bin', 'turbo'),
    [
      'run',
      'type-check',
      '--filter=!@tuturuuu/tanstack-web',
      '--dry=json',
      '--cache=local:rw',
      '--no-update-notifier',
    ],
    { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
  );
  const graph = parseDryJson(stdout);
  assert.ok(Array.isArray(graph?.tasks), 'Turbo should emit a task graph');

  const scheduled = graph.tasks.filter(
    ({ command }) => command && command !== '<NONEXISTENT>'
  );
  const appBuilds = scheduled
    .filter(
      ({ task, directory }) => task === 'build' && /^apps[/\\]/.test(directory)
    )
    .map(({ taskId }) => taskId);
  assert.deepEqual(appBuilds, []);
  for (const taskId of [
    '@tuturuuu/admin#type-check',
    '@tuturuuu/ops-hub#type-check',
  ]) {
    assert.ok(
      scheduled.some((task) => task.taskId === taskId),
      `Expected ${taskId}`
    );
  }
});

test('type-check workflow Bun version matches the repo packageManager pin', () => {
  const rootPackageJson = readJson('package.json');
  const expectedBunVersion = rootPackageJson.packageManager.replace(
    /^bun@/,
    ''
  );
  const workflowSource = fs.readFileSync(
    path.join(repoRoot, '.github/workflows/type-check.yaml'),
    'utf8'
  );
  const bunVersionMatch = workflowSource.match(/bun-version:\s*([^\s]+)/);

  assert.ok(bunVersionMatch, 'Expected bun-version in type-check workflow');
  assert.equal(bunVersionMatch[1], expectedBunVersion);
});

test('workspace tsc build type-check scripts use the cache-invalidation wrapper', () => {
  const wrapper = 'node ../../scripts/run-tsc-build.js --build';
  // Tasks chains its native Start and host-config projects after the wrapper.
  const chainedWrapperScripts = {
    'apps/tasks/package.json': 'type-check:native',
    // Forms also checks its Cloudflare project after the wrapped build check.
    'apps/forms/package.json': 'type-check:cloudflare',
    // Drive checks its Start + Void Cloudflare project the same way.
    'apps/drive/package.json': 'type-check:cloudflare',
    // Marketing checks its roadmap routes with @tuturuuu/roadmap-core's options.
    'apps/marketing/package.json': 'type-check:roadmap',
    // Whiteboards checks its Cloudflare project like Forms.
    'apps/whiteboards/package.json': 'type-check:cloudflare',
  };
  const invalidScripts = [];

  for (const packageJsonPath of getWorkspacePackageJsonPaths()) {
    const packageJson = readJson(packageJsonPath);
    const typeCheckScript = packageJson.scripts?.['type-check'];

    if (!typeCheckScript?.includes('--build')) {
      continue;
    }

    const chainedScriptName = chainedWrapperScripts[packageJsonPath];
    const chainedTarget = packageJson.scripts?.[chainedScriptName];
    const isAllowedChain =
      typeCheckScript === `${wrapper} && bun run ${chainedScriptName}` &&
      typeof chainedTarget === 'string' &&
      !/--build|--force/u.test(chainedTarget);

    if (
      (typeCheckScript !== wrapper && !isAllowedChain) ||
      typeCheckScript.includes('--force')
    ) {
      invalidScripts.push({
        file: packageJsonPath,
        script: typeCheckScript,
      });
    }
  }

  assert.deepEqual(invalidScripts, []);
});

test('workspace build and dev scripts do not use legacy tsgo', () => {
  const invalidScripts = [];

  for (const packageJsonPath of getWorkspacePackageJsonPaths()) {
    const packageJson = readJson(packageJsonPath);

    for (const scriptName of ['build', 'dev']) {
      const script = packageJson.scripts?.[scriptName];

      if (typeof script === 'string' && /\btsgo\b/.test(script)) {
        invalidScripts.push({
          file: packageJsonPath,
          script: scriptName,
          command: script,
        });
      }
    }
  }

  assert.deepEqual(invalidScripts, []);
});

test('workspace direct tsc scripts own the TypeScript 7 binary', () => {
  const invalidPackages = [];

  for (const packageJsonPath of getWorkspacePackageJsonPaths()) {
    const packageJson = readJson(packageJsonPath);

    for (const scriptName of ['build', 'dev', 'type-check']) {
      const script = packageJson.scripts?.[scriptName];

      if (
        typeof script !== 'string' ||
        !/\btsc\b/.test(script) ||
        script.includes('run-tsc-build.js')
      ) {
        continue;
      }

      if (
        packageJson.devDependencies?.typescript !== expectedTypeScriptVersion
      ) {
        invalidPackages.push({
          file: packageJsonPath,
          script: scriptName,
          command: script,
          version: packageJson.devDependencies?.typescript,
        });
      }
    }
  }

  assert.deepEqual(invalidPackages, []);
});

test('workspace TypeScript dependencies use TypeScript 7', () => {
  const invalidPackages = [];

  for (const packageJsonPath of [
    'package.json',
    ...getWorkspacePackageJsonPaths(),
  ]) {
    const packageJson = readJson(packageJsonPath);

    for (const dependencyField of [
      'dependencies',
      'devDependencies',
      'peerDependencies',
      'optionalDependencies',
    ]) {
      const version = packageJson[dependencyField]?.typescript;

      if (version && version !== expectedTypeScriptVersion) {
        invalidPackages.push({
          file: packageJsonPath,
          dependencyField,
          version,
        });
      }
    }
  }

  assert.deepEqual(invalidPackages, []);
});

test('app TypeScript configs override the compatibility types wildcard', () => {
  const nextConfigPath = 'packages/typescript-config/nextjs.json';
  const nextConfig = readJson(nextConfigPath);

  assert.deepEqual(nextConfig.compilerOptions?.types, ['node'], nextConfigPath);

  for (const packageJsonPath of getWorkspacePackageJsonPaths()) {
    if (!packageJsonPath.startsWith('apps/')) {
      continue;
    }

    const configPath = path.join(
      path.dirname(packageJsonPath),
      'tsconfig.json'
    );
    const absoluteConfigPath = path.join(repoRoot, configPath);

    if (!fs.existsSync(absoluteConfigPath)) {
      continue;
    }

    const config = readJson(configPath);
    const appTypes = config.compilerOptions?.types;
    const inheritsExplicitNextTypes =
      config.extends === '@tuturuuu/typescript-config/nextjs.json';
    const declaresExplicitTypes =
      Array.isArray(appTypes) && !appTypes.includes('*');

    assert.ok(!Array.isArray(appTypes) || !appTypes.includes('*'), configPath);
    assert.ok(inheritsExplicitNextTypes || declaresExplicitTypes, configPath);
  }
});

test('Next build workspaces declare native-preview TypeScript for TS7 builds', () => {
  const invalidPackages = [];

  for (const packageJsonPath of getNextBuildPackageJsonPaths()) {
    const packageJson = readJson(packageJsonPath);
    const version = packageJson.devDependencies?.['@typescript/native-preview'];

    if (version !== expectedNativePreviewVersion) {
      invalidPackages.push({
        file: packageJsonPath,
        version,
      });
    }
  }

  assert.deepEqual(invalidPackages, []);
});

test('non-Next workspaces do not declare native-preview TypeScript', () => {
  const invalidPackages = [];
  const allowedPackageJsonPaths = new Set(getNextBuildPackageJsonPaths());

  for (const packageJsonPath of [
    'package.json',
    ...getWorkspacePackageJsonPaths(),
  ]) {
    const packageJson = readJson(packageJsonPath);

    for (const dependencyField of [
      'dependencies',
      'devDependencies',
      'peerDependencies',
      'optionalDependencies',
    ]) {
      const version =
        packageJson[dependencyField]?.['@typescript/native-preview'];

      if (
        version &&
        (!allowedPackageJsonPaths.has(packageJsonPath) ||
          dependencyField !== 'devDependencies' ||
          version !== expectedNativePreviewVersion)
      ) {
        invalidPackages.push({
          file: packageJsonPath,
          dependencyField,
          version,
        });
      }
    }
  }

  assert.deepEqual(invalidPackages, []);
});

test('workspace manifests do not declare legacy compiler compatibility packages', () => {
  const invalidPackages = [];
  const legacyCompilerPackages = [
    ['@typescript', 'type' + 'script' + '6'].join('/'),
  ];

  for (const packageJsonPath of [
    'package.json',
    ...getWorkspacePackageJsonPaths(),
  ]) {
    const packageJson = readJson(packageJsonPath);

    for (const dependencyField of [
      'dependencies',
      'devDependencies',
      'peerDependencies',
      'optionalDependencies',
    ]) {
      for (const packageName of legacyCompilerPackages) {
        const version = packageJson[dependencyField]?.[packageName];

        if (version) {
          invalidPackages.push({
            file: packageJsonPath,
            dependencyField,
            packageName,
            version,
          });
        }
      }
    }
  }

  assert.deepEqual(invalidPackages, []);
});
