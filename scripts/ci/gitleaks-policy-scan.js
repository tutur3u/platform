// Runs the pinned gitleaks binary in `dir` mode with a given policy and an
// empty ignore list, for allowlist regressions in the secret-scan suites.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

function scanWithPolicy({ binary, cwd, name, policy, root, target }) {
  const configFile = path.join(root, `${name}.toml`);
  const report = path.join(root, `${name}.json`);
  const ignore = path.join(root, 'empty-ignore');
  fs.writeFileSync(configFile, policy);
  fs.writeFileSync(ignore, '');
  const result = spawnSync(
    binary,
    [
      'dir',
      '--config',
      configFile,
      '--gitleaks-ignore-path',
      ignore,
      '--ignore-gitleaks-allow',
      '--redact',
      '--no-banner',
      '--exit-code',
      '0',
      '--report-format',
      'json',
      '--report-path',
      report,
      target,
    ],
    {
      cwd,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: root, GOMAXPROCS: '2' },
    }
  );
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(fs.readFileSync(report, 'utf8'));
}

module.exports = { scanWithPolicy };
