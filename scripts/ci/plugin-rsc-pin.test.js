const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const test = require('node:test');

const root = resolve(__dirname, '../..');
const PINNED_VERSION = '0.5.39';

test('Renovate never proposes an @vitejs/plugin-rsc update', () => {
  const renovate = JSON.parse(
    readFileSync(resolve(root, 'renovate.json'), 'utf8')
  );
  const rules = renovate.packageRules.filter((rule) =>
    rule.matchPackageNames?.includes('@vitejs/plugin-rsc')
  );
  assert.equal(rules.length, 1);
  assert.equal(rules[0].enabled, false);
  assert.equal(rules[0].matchUpdateTypes, undefined);
});

test('Dependabot does not manage npm manifests, so it cannot bump @vitejs/plugin-rsc', () => {
  const dependabot = readFileSync(
    resolve(root, '.github/dependabot.yml'),
    'utf8'
  );
  const ecosystems = [
    ...dependabot.matchAll(/package-ecosystem:\s*["']?([\w-]+)["']?/g),
  ].map((match) => match[1]);
  assert.ok(ecosystems.length > 0);
  for (const ecosystem of ecosystems) {
    assert.notEqual(ecosystem, 'npm');
    assert.notEqual(ecosystem, 'bun');
  }
});

test('every workspace manifest pins @vitejs/plugin-rsc to the qualified version', () => {
  const manifests = execFileSync(
    'git',
    [
      '-C',
      root,
      'ls-files',
      '--',
      'apps/*/package.json',
      'packages/*/package.json',
    ],
    { encoding: 'utf8' }
  )
    .split('\n')
    .filter(Boolean);
  let found = 0;
  for (const manifest of manifests) {
    const json = JSON.parse(readFileSync(resolve(root, manifest), 'utf8'));
    for (const section of [
      'dependencies',
      'devDependencies',
      'peerDependencies',
    ]) {
      const version = json[section]?.['@vitejs/plugin-rsc'];
      if (version === undefined) continue;
      found += 1;
      assert.equal(version, PINNED_VERSION, `${manifest} ${section}`);
    }
  }
  assert.ok(found > 0);
});
