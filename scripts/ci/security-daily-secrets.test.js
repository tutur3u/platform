const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  ACCEPTED_FINDINGS,
  STOREFRONT_DEMO_FINDINGS,
  allowFinding,
} = require('./security-daily-secrets');
const file = 'apps/web/e2e/helpers/environment.ts';
const demoLine = fs
  .readFileSync(path.resolve(__dirname, '../../', file), 'utf8')
  .split('\n')[9];
const finding = {
  File: file,
  StartLine: 10,
  EndLine: 10,
  Commit: 'a'.repeat(40),
  RuleID: 'jwt',
};
test('allows exactly the two public demo JWT source locations', () => {
  assert.equal(
    allowFinding(finding, () => demoLine),
    true
  );
  assert.equal(
    allowFinding(
      {
        ...finding,
        File: 'scripts/e2e-local-environment.js',
        StartLine: 13,
        EndLine: 13,
      },
      () => demoLine
    ),
    true
  );
});
test('rejects a different line, path, rule or historical source content', () => {
  for (const changed of [
    { File: 'other.ts' },
    { StartLine: 11, EndLine: 11 },
    { EndLine: 12 },
    { RuleID: 'private-key' },
    { Commit: 'not-a-sha' },
  ])
    assert.equal(
      allowFinding({ ...finding, ...changed }, () => demoLine),
      false
    );
  assert.equal(
    allowFinding(finding, () => 'synthetic-other-value'),
    false
  );
});
test('every accepted finding records a rule, digest and reason', () => {
  for (const entry of ACCEPTED_FINDINGS) {
    assert.match(entry.rule, /^[a-z-]+$/);
    assert.match(entry.digest, /^[0-9a-f]{64}$/);
    assert.ok(entry.reason.length > 10);
  }
});
test('allows the synthetic SDK session token only under its own rule', () => {
  const sdkFile = 'packages/sdk/src/cli/upskii/product-commands.test.ts';
  const sdkLine = fs
    .readFileSync(path.resolve(__dirname, '../../', sdkFile), 'utf8')
    .split('\n')[433];
  const sdkFinding = {
    File: sdkFile,
    StartLine: 434,
    EndLine: 434,
    Commit: 'b'.repeat(40),
    RuleID: 'generic-api-key',
  };
  assert.equal(
    allowFinding(sdkFinding, () => sdkLine),
    true
  );
  assert.equal(
    allowFinding({ ...sdkFinding, RuleID: 'jwt' }, () => sdkLine),
    false
  );
  assert.equal(
    allowFinding(sdkFinding, () => `${sdkLine} `),
    false
  );
  assert.equal(
    allowFinding({ ...finding, RuleID: 'generic-api-key' }, () => demoLine),
    false
  );
});
test('a missing blob cannot suppress a finding', () => {
  assert.equal(
    allowFinding(finding, () => {
      throw new Error('missing blob');
    }),
    false
  );
});

const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');

// Finds the reviewed lines by their digest, so an edit elsewhere in the source
// file does not break this test.
function reviewedLines(entry) {
  const lines = fs
    .readFileSync(path.resolve(__dirname, '../../', entry.file), 'utf8')
    .split('\n');
  const size = (entry.endLine ?? entry.line) - entry.line + 1;
  for (let start = 0; start + size <= lines.length; start += 1) {
    const text = lines.slice(start, start + size).join('\n');
    if (sha256(text) === entry.digest) return text;
  }
  assert.fail(`${entry.file}: the reviewed value is gone; remove its entry`);
}

// Commits the given content in a throwaway repository and runs the real
// summarizer on a redacted report that points at it.
function runScan(t, files, locations) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'daily-secrets-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=test',
        '-c',
        'user.email=test@example.com',
        '-c',
        'commit.gpgsign=false',
        '-c',
        'core.hooksPath=/dev/null',
        ...args,
      ],
      { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    );
  git('init', '--quiet');
  for (const [name, content] of Object.entries(files)) {
    const target = path.join(root, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  git('add', '--all');
  git('commit', '--quiet', '--message', 'fixture');
  const Commit = git('rev-parse', 'HEAD').trim();
  const input = path.join(root, 'input.json');
  const output = path.join(root, 'output.json');
  fs.writeFileSync(
    input,
    JSON.stringify(
      locations.map((location) => ({
        Commit,
        Match: 'REDACTED',
        Secret: 'REDACTED',
        ...location,
      }))
    )
  );
  const run = spawnSync(
    process.execPath,
    [path.join(__dirname, 'security-daily-secrets.js'), input, output],
    { cwd: root, encoding: 'utf8' }
  );
  const report = fs.readFileSync(output, 'utf8');
  return {
    findings: JSON.parse(report).findings,
    status: run.status,
    text: run.stdout + run.stderr + report,
  };
}

const atLine = (line, text) => `${'\n'.repeat(line - 1)}${text}\n`;
const locationOf = (entry, changed = {}) => ({
  File: entry.file,
  StartLine: entry.line,
  EndLine: entry.endLine ?? entry.line,
  RuleID: entry.rule,
  ...changed,
});

for (const entry of STOREFRONT_DEMO_FINDINGS) {
  const name = `${path.basename(entry.file)}:${entry.line}`;
  const other = 'synthetic-other-value';

  test(`${name}: the reviewed value passes`, (t) => {
    const scan = runScan(
      t,
      { [entry.file]: atLine(entry.line, reviewedLines(entry)) },
      [locationOf(entry)]
    );
    assert.deepEqual(scan.findings, []);
    assert.equal(scan.status, 0);
  });

  test(`${name}: a new value in the same place fails unprinted`, (t) => {
    // Only the quoted value changes; the name before it stays the same.
    const changed = reviewedLines(entry).replace(/'[^']+'/, `'${other}'`);
    assert.ok(changed.includes(other));
    const scan = runScan(t, { [entry.file]: atLine(entry.line, changed) }, [
      locationOf(entry),
    ]);
    assert.equal(scan.status, 1);
    assert.equal(scan.findings.length, 1);
    assert.ok(!scan.text.includes(other));
  });

  test(`${name}: a new value elsewhere in the file fails`, (t) => {
    const last = entry.endLine ?? entry.line;
    const scan = runScan(
      t,
      {
        [entry.file]:
          atLine(entry.line, reviewedLines(entry)) + `const x = '${other}';\n`,
      },
      [
        locationOf(entry),
        locationOf(entry, { StartLine: last + 1, EndLine: last + 1 }),
      ]
    );
    assert.equal(scan.status, 1);
    assert.deepEqual(
      scan.findings.map((finding) => finding.line),
      [last + 1]
    );
    assert.ok(!scan.text.includes(other));
  });

  test(`${name}: the reviewed value in another file fails unprinted`, (t) => {
    const text = reviewedLines(entry);
    const scan = runScan(t, { 'other.mjs': atLine(entry.line, text) }, [
      locationOf(entry, { File: 'other.mjs' }),
    ]);
    assert.equal(scan.status, 1);
    assert.equal(scan.findings.length, 1);
    assert.ok(!scan.text.includes(/'([^']+)'/.exec(text)[1]));
  });
}

test('a finding that spans lines is accepted only for its whole span', () => {
  const entry = STOREFRONT_DEMO_FINDINGS.find((item) => item.endLine);
  const text = reviewedLines(entry);
  const at = (EndLine) => ({
    ...locationOf(entry, { EndLine }),
    Commit: 'c'.repeat(40),
  });
  assert.equal(
    allowFinding(at(entry.endLine), () => text),
    true
  );
  for (const endLine of [entry.line, entry.endLine + 1, undefined])
    assert.equal(
      allowFinding(at(endLine), () => text),
      false
    );
});
