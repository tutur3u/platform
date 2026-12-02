const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  isRegistryDependencySpec,
  preparePackageManifest,
  resolveWorkspaceDependencyVersion,
} = require('./prepare-npm-package-manifest.js');

function writeJson(rootDir, filePath, value) {
  const absolutePath = path.join(rootDir, filePath);

  fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
  fs.writeFileSync(absolutePath, `${JSON.stringify(value, null, 2)}\n`);
}

function readJson(rootDir, filePath) {
  return JSON.parse(fs.readFileSync(path.join(rootDir, filePath), 'utf8'));
}

function createFixture() {
  const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'npm-manifest-'));

  writeJson(repoRoot, 'package.json', {
    private: true,
    workspaces: ['packages/*'],
  });
  writeJson(repoRoot, 'packages/api/package.json', {
    dependencies: {
      '@tuturuuu/types': 'workspace:*',
      zod: '^4.0.0',
    },
    devDependencies: {
      '@tuturuuu/typescript-config': 'workspace:^',
    },
    name: '@tuturuuu/api',
    optionalDependencies: {
      '@tuturuuu/devbox': 'workspace:~',
    },
    peerDependencies: {
      '@tuturuuu/ui': 'workspace:^1.2.3',
    },
    version: '0.5.0',
  });

  for (const [packageName, version] of [
    ['@tuturuuu/devbox', '0.1.0'],
    ['@tuturuuu/types', '0.3.0'],
    ['@tuturuuu/typescript-config', '0.2.0'],
    ['@tuturuuu/ui', '1.2.3'],
  ]) {
    writeJson(
      repoRoot,
      `packages/${packageName.replace('@tuturuuu/', '')}/package.json`,
      {
        name: packageName,
        version,
      }
    );
  }

  return repoRoot;
}

function writeUiPackageFixture(
  repoRoot,
  { dependency = 'file:vendor/xlsx-0.20.3.tgz', includeArchive = true } = {}
) {
  writeJson(repoRoot, 'packages/ui/package.json', {
    dependencies: {
      xlsx: dependency,
    },
    exports: {
      './xlsx': './src/xlsx.ts',
    },
    name: '@tuturuuu/ui',
    tuturuuuPublish: {
      vendoredDependencies: {
        xlsx: {
          archive: 'vendor/xlsx-0.20.3.tgz',
          exportName: './xlsx',
          exportValue: {
            types: './vendor/xlsx/types/index.d.ts',
            import: './vendor/xlsx/xlsx.mjs',
            require: './vendor/xlsx/xlsx.js',
            default: './vendor/xlsx/xlsx.js',
          },
          extractedDirectory: 'vendor/xlsx',
          members: [
            'package/LICENSE',
            'package/types/index.d.ts',
            'package/xlsx.js',
            'package/xlsx.mjs',
          ],
          source: 'file:vendor/xlsx-0.20.3.tgz',
        },
      },
    },
    version: '1.2.3',
  });
  fs.mkdirSync(path.join(repoRoot, 'packages/ui/vendor'), { recursive: true });

  if (includeArchive) {
    fs.writeFileSync(
      path.join(repoRoot, 'packages/ui/vendor/xlsx-0.20.3.tgz'),
      'fixture'
    );
  }
}

test('workspace dependency versions resolve to npm-compatible ranges', () => {
  assert.equal(
    resolveWorkspaceDependencyVersion('workspace:*', '1.2.3'),
    '1.2.3'
  );
  assert.equal(
    resolveWorkspaceDependencyVersion('workspace:^', '1.2.3'),
    '^1.2.3'
  );
  assert.equal(
    resolveWorkspaceDependencyVersion('workspace:~', '1.2.3'),
    '~1.2.3'
  );
  assert.equal(
    resolveWorkspaceDependencyVersion('workspace:^1.2.0', '1.2.3'),
    '^1.2.0'
  );
});

test('registry dependency specs accept semver ranges and dist-tags only', () => {
  for (const spec of [
    '1.2.3',
    'v1.2.3',
    '^1',
    '~1.2.x',
    '>=1.0.0 <2.0.0 || 3.x',
    '1.2 - 2',
    '*',
    'latest',
    ' next ',
  ]) {
    assert.equal(isRegistryDependencySpec(spec), true, spec);
  }
  for (const spec of [
    undefined,
    null,
    1,
    '',
    '   ',
    'workspace:*',
    'file:../fixture',
    'owner/fixture',
    'https://example.test/fixture',
    'latest.tgz',
    '.hidden',
  ]) {
    assert.equal(isRegistryDependencySpec(spec), false, String(spec));
  }
});

test('preparePackageManifest rewrites workspace protocol dependencies', () => {
  const repoRoot = createFixture();
  const result = preparePackageManifest({
    packageDir: 'packages/api',
    repoRoot,
  });
  const packageJson = readJson(repoRoot, 'packages/api/package.json');

  assert.deepEqual(
    result.rewrites.map((rewrite) => [
      rewrite.field,
      rewrite.name,
      rewrite.from,
      rewrite.to,
    ]),
    [
      ['dependencies', '@tuturuuu/types', 'workspace:*', '0.3.0'],
      [
        'devDependencies',
        '@tuturuuu/typescript-config',
        'workspace:^',
        '^0.2.0',
      ],
      ['optionalDependencies', '@tuturuuu/devbox', 'workspace:~', '~0.1.0'],
      ['peerDependencies', '@tuturuuu/ui', 'workspace:^1.2.3', '^1.2.3'],
    ]
  );
  assert.equal(packageJson.dependencies['@tuturuuu/types'], '0.3.0');
  assert.equal(
    packageJson.devDependencies['@tuturuuu/typescript-config'],
    '^0.2.0'
  );
  assert.equal(packageJson.optionalDependencies['@tuturuuu/devbox'], '~0.1.0');
  assert.equal(packageJson.peerDependencies['@tuturuuu/ui'], '^1.2.3');
  assert.equal(packageJson.dependencies.zod, '^4.0.0');
});

test('preparePackageManifest embeds UI vendored xlsx for portable npm installs', () => {
  const repoRoot = createFixture();

  writeUiPackageFixture(repoRoot);

  const extractions = [];

  const result = preparePackageManifest({
    extractTarball: ({ archivePath, destinationPath, members }) => {
      extractions.push({ archivePath, destinationPath, members });
      for (const relativePath of [
        'LICENSE',
        'types/index.d.ts',
        'xlsx.js',
        'xlsx.mjs',
      ]) {
        const filePath = path.join(destinationPath, relativePath);
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        fs.writeFileSync(filePath, 'fixture');
      }
    },
    packageDir: 'packages/ui',
    repoRoot,
  });
  const packageJson = readJson(repoRoot, 'packages/ui/package.json');

  assert.deepEqual(
    result.rewrites.map((rewrite) => [
      rewrite.field,
      rewrite.name,
      rewrite.from,
      rewrite.to,
    ]),
    [
      [
        'dependencies',
        'xlsx',
        'file:vendor/xlsx-0.20.3.tgz',
        'embedded:vendor/xlsx',
      ],
    ]
  );
  assert.deepEqual(extractions, [
    {
      archivePath: path.join(repoRoot, 'packages/ui/vendor/xlsx-0.20.3.tgz'),
      destinationPath: path.join(repoRoot, 'packages/ui/vendor/xlsx'),
      members: [
        'package/LICENSE',
        'package/types/index.d.ts',
        'package/xlsx.js',
        'package/xlsx.mjs',
      ],
    },
  ]);
  assert.equal(
    fs.existsSync(path.join(repoRoot, 'packages/ui/vendor/xlsx-0.20.3.tgz')),
    false
  );
  assert.equal(packageJson.dependencies.xlsx, undefined);
  assert.equal(packageJson.tuturuuuPublish, undefined);
  assert.deepEqual(packageJson.exports['./xlsx'], {
    types: './vendor/xlsx/types/index.d.ts',
    import: './vendor/xlsx/xlsx.mjs',
    require: './vendor/xlsx/xlsx.js',
    default: './vendor/xlsx/xlsx.js',
  });
});

test('preparePackageManifest rejects a missing vendored archive', () => {
  const repoRoot = createFixture();

  writeUiPackageFixture(repoRoot, { includeArchive: false });

  assert.throws(
    () => preparePackageManifest({ packageDir: 'packages/ui', repoRoot }),
    /missing vendored archive vendor\/xlsx-0\.20\.3\.tgz/
  );
});

test('preparePackageManifest rejects an incomplete vendored extraction', () => {
  const repoRoot = createFixture();

  writeUiPackageFixture(repoRoot);

  assert.throws(
    () =>
      preparePackageManifest({
        extractTarball: ({ destinationPath }) => {
          for (const relativePath of [
            'LICENSE',
            'types/index.d.ts',
            'xlsx.js',
          ]) {
            const filePath = path.join(destinationPath, relativePath);
            fs.mkdirSync(path.dirname(filePath), { recursive: true });
            fs.writeFileSync(filePath, 'fixture');
          }
        },
        packageDir: 'packages/ui',
        repoRoot,
      }),
    /did not extract required vendored file \.\/vendor\/xlsx\/xlsx\.mjs/
  );
});

test('preparePackageManifest rejects a vendored dependency source mismatch', () => {
  const repoRoot = createFixture();

  writeUiPackageFixture(repoRoot, {
    dependency: 'file:vendor/not-the-vetted-archive.tgz',
  });

  assert.throws(
    () => preparePackageManifest({ packageDir: 'packages/ui', repoRoot }),
    /must declare dependencies\.xlsx as file:vendor\/xlsx-0\.20\.3\.tgz/
  );
});

test('preparePackageManifest allows registry ranges and tags', (t) => {
  const repoRoot = createFixture();
  t.after(() => fs.rmSync(repoRoot, { recursive: true, force: true }));
  const manifestPath = 'packages/api/package.json';
  const packageJson = readJson(repoRoot, manifestPath);
  Object.assign(packageJson.dependencies, {
    exact: '1.2.3-beta.1+build',
    ranges: '  ^1.2 || >=2 <3  ',
    hyphen: '1.2.3 - 2.3.4',
    wildcard: '*',
    tag: 'Next-Canary.1',
  });
  writeJson(repoRoot, manifestPath, packageJson);
  assert.doesNotThrow(() =>
    preparePackageManifest({ packageDir: 'packages/api', repoRoot })
  );
});

test('preparePackageManifest rejects non-registry dependency specs across fields', (t) => {
  const repoRoot = createFixture();
  t.after(() => fs.rmSync(repoRoot, { recursive: true, force: true }));
  const manifestPath = 'packages/api/package.json';
  const packageJson = readJson(repoRoot, manifestPath);
  const specs = [
    'file:vendor/fixture.tgz',
    'link:../fixture',
    'workspace:../fixture',
    'portal:../fixture',
    'git+file:../fixture',
    'git+https://example.test/fixture.git',
    'git+http://example.test/fixture.git',
    'git+ssh://git@example.test/fixture.git',
    'git://example.test/fixture.git',
    'ssh://git@example.test/fixture.git',
    'git@example.test:owner/fixture.git',
    'github:owner/fixture',
    'gitlab:owner/fixture',
    'bitbucket:owner/fixture',
    'gist:fixture',
    'owner/fixture',
    'http://example.test/fixture.tgz',
    'https://example.test/fixture.tgz',
    './fixture',
    '../fixture',
    '/fixture',
    '~/fixture',
    '~',
    'C:\\fixture',
    'fixture.tgz',
    'fixture.tar.gz',
    'fixture.tar',
    '1.2.3-prerelease.tar.gz',
    'npm:fixture@latest',
  ];
  const badSpecs = specs.flatMap((spec) => [
    spec,
    spec.toUpperCase(),
    ` \t${spec}\t `,
    ` \t${spec.toUpperCase()}\t `,
  ]);
  for (const field of [
    'dependencies',
    'devDependencies',
    'peerDependencies',
    'optionalDependencies',
  ]) {
    for (const spec of [...badSpecs, '', '  ', 123, null]) {
      writeJson(repoRoot, manifestPath, {
        ...packageJson,
        [field]: { ...packageJson[field], '@tuturuuu/types': spec },
      });
      assert.throws(
        () => preparePackageManifest({ packageDir: 'packages/api', repoRoot }),
        /cannot publish/,
        JSON.stringify({ field, spec })
      );
    }
  }
});

test('preparePackageManifest rejects unknown workspace protocol dependencies', () => {
  const repoRoot = createFixture();
  const packageJson = readJson(repoRoot, 'packages/api/package.json');

  packageJson.dependencies['@tuturuuu/missing'] = 'workspace:*';
  writeJson(repoRoot, 'packages/api/package.json', packageJson);

  assert.throws(
    () => preparePackageManifest({ packageDir: 'packages/api', repoRoot }),
    /no matching workspace package exists/
  );
});
