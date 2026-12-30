import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PUBLIC_BUILD_ENV } from './web-vinext-seal.mjs';

// The families build workflow is a public-repo build: dispatch only, read-only
// token, no secrets, no Cloudflare credential, pinned actions.
const workflow = readFileSync(
  new URL(
    '../../.github/workflows/web-vinext-families-build.yaml',
    import.meta.url
  ),
  'utf8'
);
const lines = workflow.split('\n');

/** The text of one job, from its key to the next job key. */
function job(name) {
  const start = workflow.indexOf(`\n  ${name}:\n`);
  assert.ok(start >= 0, `${name} job missing`);
  const next = workflow.slice(start + 1).search(/\n {2}[a-z-]+:\n/u);
  return next < 0
    ? workflow.slice(start + 1)
    : workflow.slice(start + 1, start + 1 + next);
}
const pinJobs = ['plan', 'build', 'receipt'];

/** The lines of the top-level `key:` block (without the key line). */
function topLevelBlock(key) {
  const start = lines.findIndex((line) => line === `${key}:`);
  assert.ok(start >= 0, `${key} block missing`);
  const end = lines.findIndex(
    (line, index) => index > start && /^\S/u.test(line)
  );
  return lines.slice(start + 1, end < 0 ? undefined : end);
}

test('the workflow runs on production push and workflow_dispatch only', () => {
  const triggers = topLevelBlock('on')
    .filter((line) => /^ {2}\S/u.test(line))
    .map((line) => line.trim());
  assert.deepEqual(triggers, ['push:', 'workflow_dispatch:']);
  assert.doesNotMatch(
    workflow,
    /\b(?:pull_request|pull_request_target|schedule|workflow_run|workflow_call|repository_dispatch)\s*:/u
  );
  const inputs = topLevelBlock('on').join('\n');
  assert.match(inputs, /^ {4}branches:\n {6}- production$/mu);
  assert.match(inputs, /^ {6}source_sha:\n(?: {8}.*\n)*? {8}required: false/mu);
  assert.match(inputs, /^ {6}families:\n(?: {8}.*\n)*? {8}required: false/mu);
});

function permissionsOf(text) {
  const match = /^ {4}permissions:\n((?: {6}.*\n)+)/mu.exec(`${text}\n`);
  assert.ok(match, 'job declares its permissions');
  return match[1]
    .trim()
    .split('\n')
    .map((line) => line.trim())
    .sort();
}

test('jobs that run pin code hold contents: read only', () => {
  assert.deepEqual(
    topLevelBlock('permissions').map((line) => line.trim()),
    ['contents: read']
  );
  assert.deepEqual(permissionsOf(job('plan')), [
    'actions: read',
    'contents: read',
    'deployments: read',
  ]);
  for (const name of pinJobs.filter((name) => name !== 'plan')) {
    assert.deepEqual(permissionsOf(job(name)), ['contents: read'], name);
    assert.doesNotMatch(job(name), /id-token|attestations|:\s*write\b/u, name);
  }
  assert.doesNotMatch(workflow, /permissions:\s*(?:write-all|read-all)/u);
});

test('only the attest job signs, and it runs no pin code', () => {
  const attest = job('attest');
  assert.deepEqual(permissionsOf(attest), [
    'actions: read',
    'attestations: write',
    'contents: read',
    'id-token: write',
  ]);
  assert.match(attest, /^ {4}needs: \[plan, receipt\]$/mu);
  assert.doesNotMatch(
    attest,
    /actions\/checkout|setup-node|setup-bun|\bnode |\bbun |download-artifact|scripts\//u
  );
  assert.match(attest, /actions\/attest-build-provenance@[0-9a-f]{40}/u);
  assert.match(attest, /subject-checksums:/u);
  const writers = workflow
    .split('\n')
    .filter((line) => /:\s*write\b/u.test(line));
  assert.equal(writers.length, 2);
  assert.match(
    workflow,
    /^run-name: Web vinext families \$\{\{ inputs\.source_sha \|\| inputs\.sha \|\| github\.sha \}\}$/mu
  );
});

test('the workflow reads no secret and carries no Cloudflare credential', () => {
  assert.doesNotMatch(workflow, /secrets\./u);
  assert.doesNotMatch(workflow, /secrets\s*\[/u);
  assert.doesNotMatch(workflow, /toJSON\(\s*secrets/u);
  assert.doesNotMatch(
    workflow,
    /CLOUDFLARE_(?:API_TOKEN|ACCOUNT_ID)|CF_API_TOKEN/u
  );
  const executable = lines
    .filter((line) => !line.trimStart().startsWith('#'))
    .join('\n');
  assert.doesNotMatch(executable, /\bdeploy\b|api\.cloudflare\.com/u);
  assert.match(workflow, /persist-credentials: false/u);
  for (const line of lines.filter((line) =>
    /persist-credentials/u.test(line)
  )) {
    assert.match(line, /persist-credentials: false/u);
  }
});

test('the build env is exactly the public variables, from vars', () => {
  const names = [
    ...workflow.matchAll(
      /^ {6}(NEXT_PUBLIC_[A-Z0-9_]+): \$\{\{ vars\.([A-Z0-9_]+) \}\}$/gmu
    ),
  ];
  assert.deepEqual(
    names.map((match) => match[1]).sort(),
    [...PUBLIC_BUILD_ENV].sort()
  );
  for (const match of names) assert.equal(match[1], match[2]);
  assert.match(workflow, /^ {4}environment: web-vinext-build$/mu);
  assert.match(workflow, /web-vinext-seal\.mjs env-guard/u);
});

test('the sticky key revoke variable reaches the family build', () => {
  assert.match(
    workflow,
    /^ {6}AI_BYOK_REVOKE_BINDING_ENABLED: \$\{\{ vars\.AI_BYOK_REVOKE_BINDING_ENABLED == 'true' && 'true' \|\| 'false' \}\}$/mu
  );
});

test('the credits Hyperdrive id reaches the family build as a variable', () => {
  assert.match(
    workflow,
    /^ {6}CREDITS_HYPERDRIVE_ID: \$\{\{ vars\.CREDITS_HYPERDRIVE_ID \}\}$/mu
  );
});

test('the public SSO values reach the family build', () => {
  for (const name of ['SSO_SIGNER_BINDING_ENABLED', 'SSO_SAML_ENABLED'])
    assert.ok(
      workflow.includes(
        `\n      ${name}: \${{ vars.${name} == 'true' && 'true' || 'false' }}\n`
      ),
      name
    );
  assert.ok(
    workflow.includes(
      '\n      SSO_SAML_TRUSTED_CERTIFICATES: ${{ vars.SSO_SAML_TRUSTED_CERTIFICATES }}\n'
    )
  );
});

test('actions are pinned to full commit SHAs', () => {
  const uses = [...workflow.matchAll(/^\s+(?:- )?uses: (\S+)/gmu)].map(
    (match) => match[1]
  );
  assert.ok(uses.length > 0);
  for (const target of uses) {
    if (target.startsWith('./')) continue;
    assert.match(target, /^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/u, target);
  }
});

test('the pin is validated and checked out exactly', () => {
  assert.match(workflow, /\^\[0-9a-f\]\{40\}\$/u);
  assert.match(workflow, /git merge-base --is-ancestor "\$SHA" origin\/main/u);
  assert.match(
    workflow,
    /git ls-remote --exit-code --heads origin production/u
  );
  assert.match(
    workflow,
    /git merge-base --is-ancestor "\$SHA" origin\/production/u
  );
  assert.match(workflow, /test "\$\(git rev-parse HEAD\)" = "\$SHA"/u);
  assert.match(
    job('plan'),
    /git rev-list --first-parent --max-count=256 HEAD \| grep -Fx "\$SHA"/u
  );
  assert.match(
    job('plan'),
    /requirePinnedSource\(\{app: 'web', source: SHA, dispatch: GITHUB_SHA\}\)/u
  );
  assert.match(job('plan'), /test "\$BOTH" = false/u);
  assert.match(job('plan'), /test "\$GITHUB_RUN_ATTEMPT" = 1/u);
  const refs = [...workflow.matchAll(/^ {10}ref: (.+)$/gmu)].map(
    (match) => match[1]
  );
  assert.deepEqual(refs, [
    '${{ github.sha }}',
    '${{ needs.plan.outputs.sha }}',
    '${{ github.sha }}',
    '${{ github.sha }}',
  ]);
  assert.match(
    job('build'),
    /node \.vinext-tools\/scripts\/ci\/web-vinext-seal\.mjs seal/u
  );
  // Inputs reach shell through env, never by expression interpolation.
  for (const line of lines.filter((line) =>
    /^\s+(?:run: |[^:]*\$\(|echo)/u.test(line)
  )) {
    assert.doesNotMatch(line, /\$\{\{\s*inputs\./u, line);
  }
  assert.match(
    workflow,
    /if: github\.repository == 'tutur3u\/platform' && \(\(github\.event_name == 'workflow_dispatch' && github\.ref == 'refs\/heads\/main'\) \|\| \(github\.event_name == 'push' && github\.ref == 'refs\/heads\/production'\)\)/u
  );
});

test('artifacts are sealed, verified and kept for a bounded time', () => {
  assert.match(workflow, /web-vinext-seal\.mjs seal /u);
  assert.match(
    workflow,
    /web-vinext-sealed-artifact\.mjs \\\n\s+"\$RUNNER_TEMP\/sealed\/\$FAMILY"/u
  );
  assert.match(workflow, /web-vinext-seal\.mjs receipt /u);
  assert.match(workflow, /web-vinext-sealed-artifact\.mjs --receipt/u);
  // A single matched artifact downloads flat; it is nested before the receipt.
  assert.match(
    job('receipt'),
    /web-vinext-seal\.mjs layout \\\n\s+--root "\$RUNNER_TEMP\/sealed" --families "\$FAMILIES"\n\s+node scripts\/ci\/web-vinext-seal\.mjs receipt /u
  );
  const retention = [...workflow.matchAll(/retention-days: (\d+)/gu)].map(
    (match) => Number(match[1])
  );
  assert.equal(retention.length, 2);
  for (const days of retention) assert.ok(days >= 1 && days <= 14);
  assert.match(workflow, /name: web-vinext-sealed-\$\{\{ matrix\.family \}\}/u);
  assert.match(workflow, /name: web-vinext-sealed-receipt/u);
  assert.match(workflow, /^ {4}needs: \[plan, build\]$/mu);
  assert.doesNotMatch(workflow, /if: (?:always|failure|cancelled)\(\)/u);
});
