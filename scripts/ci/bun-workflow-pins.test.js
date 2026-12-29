const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { readWorkflow } = require('./workflow-yaml-test-helper');
const { repoRoot } = require('./workflow-config-test-helpers.js');

test('workflows use the repo Bun setup and install retry helpers', () => {
  const workflowsDir = path.join(repoRoot, '.github', 'workflows');
  const workflowFiles = fs
    .readdirSync(workflowsDir)
    .filter((fileName) => fileName.endsWith('.yaml'));
  const packageJson = JSON.parse(
    fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')
  );
  const bunVersion = packageJson.packageManager.replace(/^bun@/, '');

  const retainedPins = new Map([['tanstack-route-manifest.yaml', '1.4.1']]);

  for (const workflowFile of workflowFiles) {
    const workflow = fs.readFileSync(
      path.join(workflowsDir, workflowFile),
      'utf8'
    );

    assert.doesNotMatch(
      workflow,
      /oven-sh\/setup-bun/,
      `${workflowFile} must use the local Bun setup retry action`
    );
    assert.doesNotMatch(
      workflow,
      /^\s*run:\s*bun (?:install|setup)\b/m,
      `${workflowFile} must run Bun install/setup through scripts/ci/run-with-backoff.sh`
    );
    assert.doesNotMatch(
      workflow,
      /^\s*run:\s*bunx\b/m,
      `${workflowFile} must use "bun x" because the local Bun setup action only installs the bun binary`
    );

    if (
      workflowFile === 'deploy-coordinator-cloudflare.yaml' ||
      workflow.includes('./.github/actions/setup-bun-with-retry')
    ) {
      const expectedVersion = retainedPins.get(workflowFile) ?? bunVersion;
      assert.ok(
        workflow.indexOf('actions/checkout') <
          workflow.indexOf('./.github/actions/setup-bun-with-retry'),
        `${workflowFile} must checkout the repo before using the local Bun setup action`
      );
      if (workflowFile === 'deploy-coordinator-cloudflare.yaml') {
        const { jobs } = readWorkflow(workflowFile);
        const pins = Object.entries(jobs).flatMap(([name, job]) =>
          (job.steps ?? [])
            .filter(
              (step) => step.uses === './.github/actions/setup-bun-with-retry'
            )
            .map((step) => [name, step.with['bun-version']])
        );
        assert.deepEqual(pins, [
          ['validate', `\${{ steps.selected.outputs.bun || '${bunVersion}' }}`],
          ['deploy', '${{ steps.selected.outputs.bun }}'],
        ]);
      } else {
        assert.match(
          workflow,
          new RegExp(`bun-version: ${expectedVersion.replaceAll('.', '\\.')}`),
          `${workflowFile} must pin Bun to its active or retained runtime`
        );
      }
    }
  }
});

test('active Dockerfiles install with the packageManager Bun runtime', () => {
  // A Bun image older than packageManager rewrites bun.lock during
  // `bun install --frozen-lockfile` and fails the deps stage.
  const { execFileSync } = require('node:child_process');
  const packageJson = JSON.parse(
    fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')
  );
  const bunVersion = packageJson.packageManager.replace(/^bun@/, '');
  const retiredPrefixes = ['apps/tanstack-web/'];
  const dockerfiles = execFileSync(
    'git',
    ['ls-files', '*Dockerfile', '*.Dockerfile'],
    { cwd: repoRoot, encoding: 'utf8' }
  )
    .split('\n')
    .filter(Boolean)
    .filter(
      (file) => !retiredPrefixes.some((prefix) => file.startsWith(prefix))
    );
  let checkedImages = 0;

  for (const dockerfile of dockerfiles) {
    const content = fs.readFileSync(path.join(repoRoot, dockerfile), 'utf8');
    for (const match of content.matchAll(
      /^(?:FROM\s+|ARG\s+\w+=)(?:docker\.io\/)?oven\/bun:([0-9]+\.[0-9]+\.[0-9]+)/gm
    )) {
      checkedImages += 1;
      assert.equal(
        match[1],
        bunVersion,
        `${dockerfile} must use oven/bun:${bunVersion} to match packageManager`
      );
    }
  }

  assert.ok(checkedImages > 0, 'expected at least one oven/bun Dockerfile');
});

test('the playground image builds only from its digest-pinned base', () => {
  // The image workflow checks this argument's digest before it pulls, so every
  // stage has to use it.
  const dockerfile = fs.readFileSync(
    path.join(repoRoot, 'apps/playground-execution/container/Dockerfile'),
    'utf8'
  );

  assert.match(
    dockerfile,
    /^ARG BASE_IMAGE=docker\.io\/oven\/bun:[0-9a-z.-]+@sha256:[0-9a-f]{64}$/m
  );
  assert.deepEqual(dockerfile.match(/^FROM\s.*$/gim), ['FROM ${BASE_IMAGE}']);
});
