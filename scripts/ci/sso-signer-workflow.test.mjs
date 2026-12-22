import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { SIGNER_TEXT } from './sso-signer-output-validation.mjs';

const read = (path) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const workflow = read('.github/workflows/sso-signer-cloudflare.yaml');
const [build, publish] = workflow.split(/^ {2}publish:$/mu);
const VALUES = [
  ...SIGNER_TEXT,
  'SSO_SIGNER_HYPERDRIVE_ID',
  'SSO_SAML_TRUSTED_CERTIFICATES',
];

test('only an explicit production dispatch publishes the signer', () => {
  assert.doesNotMatch(workflow, /^ {2}(?:push|pull_request|schedule|workflow_run):/mu);
  assert.match(build, /publish:\n(?: {8}.*\n)*? {8}default: false/u);
  for (const rule of [
    'inputs.publish &&',
    "vars.SSO_SIGNER_PUBLICATION_READY == 'true'",
    "github.ref == 'refs/heads/production'",
    'inputs.source_sha == github.sha',
  ])
    assert.ok(publish.includes(rule), rule);
  assert.match(publish, /^ {4}environment: sso-signer-production$/mu);
});

test('secrets reach the deploy step alone, and never a private signing key', () => {
  assert.doesNotMatch(build, /secrets\./u);
  const [before, deploy] = publish.split('- name: Deploy the sealed Worker');
  assert.doesNotMatch(before, /secrets\./u);
  assert.deepEqual(
    [...deploy.matchAll(/secrets\.([A-Z_]+)/gu)].map(([, name]) => name),
    [
      'SSO_SIGNER_CLOUDFLARE_API_TOKEN',
      'SSO_SIGNER_REQUEST_KEY',
      'SSO_SIGNER_CONTROL_KEY',
    ]
  );
  assert.doesNotMatch(workflow, /SSO_SIGNING_KEY/u);
  const check = deploy.indexOf('secrets=$(');
  const run = deploy.indexOf('"$cf_bin" deploy --prebuilt');
  assert.ok(check > 0 && run > check);
});

test('both jobs read the same values and check the emitted Worker', () => {
  for (const name of VALUES) {
    const line = `\n      ${name}: \${{ vars.${name} }}\n`;
    assert.ok(build.includes(line), `build ${name}`);
    assert.ok(publish.includes(line), `publish ${name}`);
  }
  assert.match(build, /bun run --cwd apps\/sso-signer build/u);
  assert.match(build, /verify-sso-signer-output\.mjs apps\/sso-signer/u);
  assert.match(
    publish,
    /verify-sso-signer-output\.mjs "\$sealed_output" --publish/u
  );
});

test('the task graph forwards every value the signer config reads', () => {
  const { tasks } = JSON.parse(read('apps/sso-signer/turbo.json'));
  for (const task of ['build', 'type-check'])
    for (const name of [...SIGNER_TEXT, 'SSO_SIGNER_HYPERDRIVE_ID'])
      assert.ok(tasks[task].env.includes(name), `${task} ${name}`);
});
