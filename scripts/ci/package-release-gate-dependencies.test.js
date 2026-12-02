const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { getReleaseWorkflowFiles } = require('./package-release-workspaces.js');

const repoRoot = path.resolve(__dirname, '..', '..');
const GATE_COMMAND =
  /run: node (scripts\/ci\/package-release-readiness\.js) gate-package-release (\S+)/u;

// Release gate jobs run without an install. Rejecting every bare specifier
// reproduces that even on machines where node_modules exists.
const BLOCK_INSTALLED_PACKAGES = `
const Module = require('node:module');
const path = require('node:path');
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  const local = request.startsWith('.') || path.isAbsolute(request);
  if (!local && !Module.isBuiltin(request)) {
    throw new Error('Release gate required an installed package: ' + request);
  }
  return resolve.call(this, request, ...rest);
};
`;

function createSandbox(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'release-gate-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const preload = path.join(directory, 'block-installed-packages.cjs');
  fs.writeFileSync(preload, BLOCK_INSTALLED_PACKAGES);
  // Answer `npm view` locally so the gate never reaches the registry.
  fs.writeFileSync(path.join(directory, 'npm'), '#!/bin/sh\nexit 0\n', {
    mode: 0o755,
  });
  return { directory, preload };
}

function runWithoutPackages({ directory, preload }, args) {
  return spawnSync(process.execPath, ['--require', preload, ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
    env: {
      ...process.env,
      GITHUB_OUTPUT: path.join(directory, 'github-output'),
      PATH: `${directory}${path.delimiter}${process.env.PATH}`,
    },
  });
}

test('the sandbox blocks installed packages', (t) => {
  const result = runWithoutPackages(createSandbox(t), [
    '-e',
    "require('semver')",
  ]);

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /required an installed package: semver/);
});

test('every package release gate runs without installed packages', (t) => {
  const sandbox = createSandbox(t);
  const workflows = getReleaseWorkflowFiles(repoRoot);
  assert.ok(workflows.includes('release-sdk-package.yaml'));

  for (const workflow of workflows) {
    const source = fs.readFileSync(
      path.join(repoRoot, '.github/workflows', workflow),
      'utf8'
    );
    const command = source.match(GATE_COMMAND);
    assert.ok(command, `${workflow} must run the shared release gate`);
    const [, script, packageDir] = command;
    const outputPath = path.join(sandbox.directory, 'github-output');
    fs.writeFileSync(outputPath, '');

    const result = runWithoutPackages(sandbox, [
      script,
      'gate-package-release',
      packageDir,
    ]);

    assert.equal(result.status, 0, `${workflow}: ${result.stderr}`);
    assert.match(
      fs.readFileSync(outputPath, 'utf8'),
      /^should_publish=false$/mu,
      workflow
    );
  }
});
