#!/usr/bin/env node
const crypto = require('node:crypto');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');

// Reviewed false positives, each pinned to rule, location and exact line bytes.
// This is not a path allowlist: another value at the same location still fails.
// `endLine` marks a finding that spans lines, such as a name with its value on
// the next line. The digest covers every line of the span, so it always covers
// the value.
const DEMO_JWTS = [
  { file: 'apps/web/e2e/helpers/environment.ts', line: 10 },
  { file: 'scripts/e2e-local-environment.js', line: 13 },
].map((entry) => ({
  ...entry,
  rule: 'jwt',
  digest: '77e3598e8e9e9dc357dd10c5dcfc908706d2762611ffdbaae0a7cbc4d00e3a04',
  reason: 'Public Supabase local-demo JWT used by E2E fixtures.',
}));
const STOREFRONT_DEMO_FINDINGS = [
  {
    file: 'apps/storefront/cloudflare/e2e-serve.test.ts',
    line: 9,
    rule: 'jwt',
    digest: '2b11876669e9eedc7d398a107cd914537d59adf7a28930ec7b8a6f07af19179b',
    reason: 'Public Supabase local-demo anon JWT used by the Storefront E2E.',
  },
  {
    file: 'apps/storefront/cloudflare/e2e-serve.test.ts',
    line: 11,
    rule: 'jwt',
    digest: '77e3598e8e9e9dc357dd10c5dcfc908706d2762611ffdbaae0a7cbc4d00e3a04',
    reason: 'Public Supabase local-demo JWT used by the Storefront E2E.',
  },
  {
    file: 'apps/storefront/cloudflare/e2e-serve.mjs',
    line: 44,
    endLine: 45,
    rule: 'generic-api-key',
    digest: '93b90c409968bae4ad2ec2bf1ac7ee263ff8a2e6b2a27a2572d4a177a24c22d1',
    reason: 'SHA-256 checksum of a public Supabase local-demo JWT.',
  },
  {
    file: 'apps/storefront/cloudflare/e2e-serve.mjs',
    line: 46,
    endLine: 47,
    rule: 'generic-api-key',
    digest: '79951788f8f4698878c6e717b8a6da134b588cf52b2544ec604397c0b70ab857',
    reason: 'SHA-256 checksum of a public Supabase local-demo JWT.',
  },
];
const ACCEPTED_FINDINGS = [
  ...DEMO_JWTS,
  ...STOREFRONT_DEMO_FINDINGS,
  {
    file: 'packages/sdk/src/cli/upskii/product-commands.test.ts',
    line: 434,
    rule: 'generic-api-key',
    digest: 'da7f19afca6a94fb852a7dab5b97ea065b3972c003a03ce9bff7b2263100d1be',
    reason: 'Synthetic CLI session access token in a unit-test config stub.',
  },
];

function readFindingLines(finding) {
  const source = execFileSync(
    'git',
    ['show', `${finding.Commit}:${finding.File}`],
    {
      cwd: process.cwd(),
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    }
  );
  return source
    .split('\n')
    .slice(finding.StartLine - 1, finding.EndLine)
    .join('\n');
}
function allowFinding(finding, readLines = readFindingLines) {
  if (!/^[0-9a-f]{40}$/.test(finding.Commit || '')) return false;
  const accepted = ACCEPTED_FINDINGS.find(
    (entry) =>
      entry.rule === finding.RuleID &&
      entry.file === finding.File &&
      entry.line === finding.StartLine &&
      (entry.endLine ?? entry.line) === finding.EndLine
  );
  if (!accepted) return false;
  try {
    const lines = readLines(finding);
    return (
      typeof lines === 'string' &&
      crypto.createHash('sha256').update(lines).digest('hex') ===
        accepted.digest
    );
  } catch {
    return false;
  }
}
function summarize(report) {
  if (!Array.isArray(report)) throw new Error('Invalid gitleaks report');
  return report
    .filter((f) => !allowFinding(f))
    .map((f) => ({
      file: f.File,
      line: f.StartLine,
      rule: f.RuleID,
      commit: f.Commit,
    }));
}
if (require.main === module) {
  try {
    const report = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
    const findings = summarize(report);
    fs.writeFileSync(
      process.argv[3],
      `${JSON.stringify({ findings }, null, 2)}\n`
    );
    console.log(
      'Secret diff: ' +
        findings.length +
        ' new finding(s); values are never printed.'
    );
    process.exitCode = findings.length ? 1 : 0;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
module.exports = {
  ACCEPTED_FINDINGS,
  DEMO_JWTS,
  STOREFRONT_DEMO_FINDINGS,
  allowFinding,
  summarize,
};
