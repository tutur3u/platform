import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { SIGNER_TEXT } from './sso-signer-output-validation.mjs';

const read = (path) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const workflow = read('.github/workflows/sso-signer-cloudflare.yaml');
const [build, publish] = workflow.split(/^ {2}publish:$/mu);
const fenceWorkflow = read('.github/workflows/sso-signer-fence.yaml');
const VALUES = [
  ...SIGNER_TEXT,
  'SSO_SIGNER_HYPERDRIVE_ID',
  'SSO_SAML_TRUSTED_CERTIFICATES',
];

/** The names under `on:`; a push or any other event would be listed here. */
const triggers = (text) =>
  [
    ...text
      .split(/^on:$/mu)[1]
      .split(/^\S/mu)[0]
      .matchAll(/^ {2}(\w+):/gmu),
  ].map(([, name]) => name);

test('neither workflow starts by itself or names another branch than main', () => {
  for (const text of [workflow, fenceWorkflow]) {
    assert.deepEqual(triggers(text), ['workflow_dispatch']);
    assert.doesNotMatch(text, /refs\/heads\/(?!main\b)|origin\/(?!main\b)/u);
    // The admission has no environment and no secret, and comes first.
    const [admission] = text
      .split(/^ {2}admission:$/mu)[1]
      .split(/^ {2}(?:build|fence):$/mu);
    assert.match(admission, /sso-signer-admission\.mjs "\$ACTION"/u);
    assert.doesNotMatch(admission, /environment:|secrets\.|continue-on-error/u);
  }
  assert.match(build, /^ {2}build:\n {4}needs: admission$/mu);
  assert.match(publish, /^ {4}needs: \[admission, build\]$/mu);
  assert.match(fenceWorkflow, /^ {2}fence:\n {4}needs: admission$/mu);
});

test('a stop has its own queue, and a repeated run cannot start signing', () => {
  assert.ok(
    fenceWorkflow.includes(
      "group: sso-signer-fence-${{ inputs.action == 'stopped' && 'stop' || 'production' }}"
    )
  );
  assert.ok(
    fenceWorkflow.includes(
      "if: github.ref == 'refs/heads/main' && (inputs.action != 'running' || github.run_attempt == 1)"
    )
  );
});

test('a start is compared with the live signer after the approval', () => {
  const [, fence] = fenceWorkflow.split(/^ {2}fence:$/mu);
  const [before, rest] = fence.split(
    "- name: Refuse a start for another commit than the live signer's"
  );
  const [check, after] = rest.split('- name: Operate the fence');
  assert.match(before, /^ {4}environment: sso-signer-production$/mu);
  assert.doesNotMatch(before, /secrets\./u);
  assert.match(check, /^ {8}if: inputs\.action == 'running'$/mu);
  assert.match(check, /^ {10}SOURCE_SHA: \$\{\{ inputs\.source_sha \}\}$/mu);
  assert.match(check, /sso-signer-live\.mjs current$/mu);
  assert.doesNotMatch(fence, /continue-on-error|always\(\)/u);
  assert.match(after, /sso-signer-fence\.mjs$/mu);
});

test('only an explicit manual run publishes the signer', () => {
  assert.match(build, /publish:\n(?: {8}.*\n)*? {8}default: false/u);
  for (const rule of [
    'inputs.publish &&',
    "vars.SSO_SIGNER_PUBLICATION_READY == 'true'",
    "github.ref == 'refs/heads/main'",
    'github.run_attempt == 1',
  ])
    assert.ok(publish.includes(rule), rule);
  assert.match(publish, /^ {4}environment: sso-signer-production$/mu);
});

test('secrets reach the last steps alone, and never a private signing key', () => {
  assert.doesNotMatch(build, /secrets\./u);
  const [before, rest] = publish.split(
    '- name: Refuse a commit older than the live signer'
  );
  assert.doesNotMatch(before, /secrets\./u);
  const [check, after] = rest.split('- name: Deploy the sealed Worker');
  const [deploy, readBack] = after.split('- name: Read back the live signer');
  const secretsIn = (text) =>
    [...text.matchAll(/secrets\.([A-Z_]+)/gu)].map(([, name]) => name);
  assert.match(check, /sso-signer-live\.mjs before$/mu);
  assert.match(readBack, /sso-signer-live\.mjs after$/mu);
  for (const step of [check, readBack])
    assert.deepEqual(secretsIn(step), ['SSO_SIGNER_CLOUDFLARE_API_TOKEN']);
  assert.deepEqual(
    secretsIn(deploy),
    [
      'SSO_SIGNER_CLOUDFLARE_API_TOKEN',
      'SSO_SIGNER_REQUEST_KEY',
      'SSO_SIGNER_CONTROL_KEY',
    ]
  );
  assert.doesNotMatch(workflow, /SSO_SIGNING_KEY/u);
  const parsed = deploy.indexOf('secrets=$(');
  const run = deploy.indexOf('"$cf_bin" deploy --prebuilt');
  assert.ok(parsed > 0 && run > parsed);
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
