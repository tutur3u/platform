import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

// The reviewed list holds no reconciled refusal yet, so the history walk and
// the candidate gate are exercised in a child process whose load hook serves
// the resolution module with two synthetic records in place of that list.
const root = dirname(fileURLToPath(import.meta.url));
const resolutionModule = join(root, 'wave1-native-production-resolution.mjs');
const fixture = join(
  root,
  'wave1-native-reconciled-refusal-wiring.fixture.mjs'
);
const anchor = `const resolutions = JSON.parse(
  readFileSync(
    new URL('./wave1-native-production-resolutions.json', import.meta.url)
  )
);`;

const base = {
  outcome: 'refused-rollback-reconciled',
  repository: 'fixture/repo',
  app: 'calendar',
  worker: 'tuturuuu-calendar',
  runId: '122',
  runAttempt: '1',
  sha: 'c'.repeat(40),
  digest: 'd'.repeat(64),
  receiptState: 'rollback-refused',
  versionId: 'c0000000-0000-4000-8000-000000000002',
  versionNumber: 42,
  deskAckId: 'DESK-ACK-1',
  authority: 'Security Desk ACK DESK-ACK-1; restore ACK RESTORE-ACK-1',
};
const records = [
  {
    ...base,
    serving: 'candidate',
    currentDeploymentId: 'e0000000-0000-4000-8000-000000000002',
    currentVersionId: 'c0000000-0000-4000-8000-000000000002',
  },
  {
    ...base,
    serving: 'rollback',
    restoreAckId: 'RESTORE-ACK-1',
    currentDeploymentId: 'e0000000-0000-4000-8000-000000000003',
    currentVersionId: 'b0000000-0000-4000-8000-000000000001',
  },
  // A second reviewed record that names the same live deployment for another
  // attempt's version. The walk never matches it, so it must pin nothing.
  {
    ...base,
    runId: '124',
    sha: '9'.repeat(40),
    digest: '8'.repeat(64),
    versionId: 'd0000000-0000-4000-8000-000000000004',
    versionNumber: 43,
    serving: 'rollback',
    restoreAckId: 'RESTORE-ACK-1',
    currentDeploymentId: 'e0000000-0000-4000-8000-000000000003',
    currentVersionId: 'b0000000-0000-4000-8000-000000000001',
  },
];

test('reconciled refusal wiring: history walk and candidate gate honor reviewed records', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'wave1-reconciled-wiring-'));
  try {
    const hook = join(scratch, 'hook.mjs');
    writeFileSync(
      hook,
      [
        "import { registerHooks } from 'node:module';",
        `const target = ${JSON.stringify(pathToFileURL(resolutionModule).href)};`,
        `const anchor = ${JSON.stringify(anchor)};`,
        'registerHooks({',
        '  load(url, context, nextLoad) {',
        '    if (url !== target) return nextLoad(url, context);',
        '    const loaded = nextLoad(url, context);',
        '    const source = String(loaded.source);',
        '    if (source.split(anchor).length !== 2)',
        "      throw new Error('Resolution list anchor moved; update the wiring hook');",
        '    return {',
        "      format: 'module',",
        '      shortCircuit: true,',
        '      source: source.replace(',
        '        anchor,',
        "        'const resolutions = JSON.parse(process.env.WAVE1_RECONCILED_RECORDS);'",
        '      ),',
        '    };',
        '  },',
        '});',
        '',
      ].join('\n')
    );
    const result = spawnSync(
      process.execPath,
      [
        '--import',
        pathToFileURL(hook).href,
        '--test',
        '--test-reporter=tap',
        fixture,
      ],
      {
        cwd: join(root, '../..'),
        env: {
          HOME: scratch,
          TMPDIR: scratch,
          PATH: dirname(process.execPath),
          WAVE1_RECONCILED_RECORDS: JSON.stringify(records),
          // A mutation run's own load hook reaches this child beneath ours.
          ...Object.fromEntries(
            ['NODE_OPTIONS', 'WAVE1_MUTATION_URL', 'WAVE1_MUTATION_FILE']
              .filter((key) => process.env[key] !== undefined)
              .map((key) => [key, process.env[key]])
          ),
        },
        timeout: 120_000,
        maxBuffer: 8 * 1024 * 1024,
        encoding: 'utf8',
      }
    );
    assert.equal(result.error, undefined, 'Wiring subprocess failed to run');
    const failures = [...result.stdout.matchAll(/^not ok \d+ - (.+)$/gmu)].map(
      (match) => match[1]
    );
    assert.deepEqual(failures, [], result.stdout + result.stderr);
    assert.match(result.stdout, /^# pass 15$/mu, result.stdout);
    assert.equal(result.status, 0, result.stderr);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});
