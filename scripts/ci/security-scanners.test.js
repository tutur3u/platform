const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  auditAdvisories,
  newBlockingAdvisories,
  redactGitleaks,
} = require('./security-scan-diff.js');

const advisory = (url, severity) => ({
  id: 1,
  severity,
  title: 't',
  url,
  vulnerable_versions: '<1',
});
test('dependency audit fails only on new high/critical advisories', () => {
  const base = {
    braces: [advisory('https://github.com/advisories/GHSA-a', 'high')],
  };
  const head = {
    braces: [advisory('https://github.com/advisories/GHSA-a', 'high')],
    esbuild: [advisory('https://github.com/advisories/GHSA-b', 'moderate')],
    forge: [advisory('https://github.com/advisories/GHSA-c', 'critical')],
  };
  assert.deepEqual(
    newBlockingAdvisories(head, base).map(({ package: pkg }) => pkg),
    ['forge']
  );
  assert.deepEqual(newBlockingAdvisories(base, base), []);
  assert.equal(auditAdvisories(head)[0].advisory, 'GHSA-a');
});

test('gitleaks output never keeps secret material', () => {
  const report = [
    {
      Commit: '0123456789abcdef',
      File: 'apps/web/.env',
      Fingerprint: '0123:apps/web/.env:generic-api-key:4',
      Match: 'API_KEY=REDACTED',
      RuleID: 'generic-api-key',
      Secret: 'REDACTED',
      StartLine: 4,
    },
  ];
  const pr = redactGitleaks(report);
  assert.deepEqual(Object.keys(pr[0]).sort(), [
    'commit',
    'file',
    'id',
    'line',
    'rule',
  ]);
  const register = redactGitleaks(report, { locations: false });
  assert.deepEqual(Object.keys(register[0]).sort(), ['id', 'rule']);
  assert.doesNotMatch(
    JSON.stringify([pr, register]),
    /REDACTED|API_KEY|Secret|Match/u
  );
  assert.equal(register[0].id, pr[0].id);
});
