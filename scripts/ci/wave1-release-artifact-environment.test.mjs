import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { assertMainReleaseAdmission } from './wave1-release-inputs.mjs';

// GH-958: a release-artifact run on main must qualify in the credential-free
// wave1-{app}-artifact environment; only a normal release uses production.
const workflow = readFileSync(
  new URL(
    '../../.github/workflows/wave1-native-production.yaml',
    import.meta.url
  ),
  'utf8'
);
const sha = 'd'.repeat(40);
const apps = ['calendar', 'mail', 'apps', 'finance', 'drive'];

function qualifyEnvironmentExpression() {
  const start = workflow.indexOf('\n  qualify:\n');
  assert.notEqual(start, -1);
  const rest = workflow.slice(start + 1);
  const next = rest.search(/\n  [^ \n]/);
  const slice = rest.slice(0, next === -1 ? rest.length : next);
  const match = slice.match(/\n    environment: (.*)\n/);
  assert.ok(match, 'qualify environment');
  return match[1];
}

function selectEnvironment(app, releaseArtifact, ref) {
  const source = qualifyEnvironmentExpression().replace(
    /^\s*\$\{\{\s*|\s*\}\}\s*$/g,
    ''
  );
  return vm.runInNewContext(
    source,
    {
      // GitHub's startsWith is case-insensitive.
      startsWith: (value, prefix) =>
        String(value).toLowerCase().startsWith(String(prefix).toLowerCase()),
      format: (template, ...args) =>
        template.replace(/\{(\d+)\}/g, (_, index) => args[Number(index)]),
      inputs: { app, 'release-artifact': releaseArtifact, 'source-sha': sha },
      github: { ref, sha },
    },
    { timeout: 100 }
  );
}

const refs = {
  main: 'refs/heads/main',
  'release-candidate': `refs/heads/release-candidate/${sha}`,
  production: 'refs/heads/production',
};

for (const app of apps)
  for (const releaseArtifact of [true, false])
    for (const [name, ref] of Object.entries(refs))
      test(`${app} release-artifact=${releaseArtifact} on ${name} selects the right environment`, () => {
        const artifact = releaseArtifact || name === 'release-candidate';
        assert.equal(
          selectEnvironment(app, releaseArtifact, ref),
          artifact ? `wave1-${app}-artifact` : `wave1-${app}-production`
        );
      });

test('a main release-artifact dispatch selects the credential-free environment', () => {
  assert.equal(
    selectEnvironment('mail', true, 'refs/heads/main'),
    'wave1-mail-artifact'
  );
  assert.equal(
    selectEnvironment('mail', false, 'refs/heads/main'),
    'wave1-mail-production'
  );
});

test('source-sha must equal the dispatched commit and the input environment stays production', () => {
  const base = {
    RELEASE_ARTIFACT: 'true',
    APP: 'mail',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_SHA: sha,
    REQUESTED_SHA: sha,
    INPUT_ENVIRONMENT: 'wave1-mail-production',
  };
  assert.deepEqual(assertMainReleaseAdmission(base), {
    sourceSha: sha,
    inputEnvironment: 'wave1-mail-production',
  });
  assert.throws(
    () =>
      assertMainReleaseAdmission({ ...base, REQUESTED_SHA: 'e'.repeat(40) }),
    /source SHA does not match/
  );
  assert.throws(
    () => assertMainReleaseAdmission({ ...base, REQUESTED_SHA: '' }),
    /source SHA does not match/
  );
});
