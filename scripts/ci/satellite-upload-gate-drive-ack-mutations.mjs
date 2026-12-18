// Single-guard mutation proof for the upload gate's Drive acknowledgement,
// without editing tracked source. Each mutant must fail its tests.
//
// Usage: node scripts/ci/satellite-upload-gate-drive-ack-mutations.mjs
//   [--out <report.json>]
// Prints the mutation table; --out also writes the JSON report.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { out: { type: 'string' } } });
const root = dirname(fileURLToPath(import.meta.url));
const ackModule = 'satellite-upload-gate-drive-ack.mjs';
const gateModule = 'satellite-upload-gate.mjs';
const ackTest = 'satellite-upload-gate-drive-ack.test.mjs';
const sources = {
  [ackModule]: readFileSync(join(root, ackModule), 'utf8'),
  [gateModule]: readFileSync(join(root, gateModule), 'utf8'),
};

const mutants = [];
// Replace a guard's whole body with `return true;`: the guard removed.
function removeGuard(label, name) {
  const source = sources[ackModule];
  const fnStart = source.indexOf(`export function ${name}(`);
  const bodyStart = source.indexOf(') {\n', fnStart) + ') {\n'.length;
  const bodyEnd = source.indexOf('\n}\n', bodyStart);
  assert.ok(fnStart > 0 && bodyStart > fnStart && bodyEnd > bodyStart, name);
  mutants.push({
    label,
    module: ackModule,
    source: `${source.slice(0, bodyStart)}  return true;${source.slice(bodyEnd)}`,
  });
}
removeGuard('guard 1 removed: worker is tuturuuu-drive', 'isAckWorker');
removeGuard(
  'guard 2 removed: pinned deployment serves the version at 100%',
  'isPinnedActiveDeployment'
);
removeGuard('guard 3 removed: pinned message annotation', 'isPinnedMessage');
removeGuard('guard 4 removed: no newer version', 'isNewestVersion');
removeGuard('guard 5 removed: hard expiry check', 'isBeforeExpiry');
removeGuard('guard 6 removed: flag is exactly "api"', 'isApiFlagged');

const replace = (module, label, from, to) => {
  const source = sources[module];
  assert.equal(source.split(from).length, 2, `Unique anchor: ${label}`);
  mutants.push({ label, module, source: source.replace(from, to) });
};
replace(
  ackModule,
  'expiry bound moved one step',
  'nowMs < ACK_EXPIRY_MS',
  'nowMs <= ACK_EXPIRY_MS'
);
replace(
  ackModule,
  'expiry constant removed',
  "Date.parse('2026-12-31T00:00:00Z')",
  'Infinity'
);
replace(
  ackModule,
  'a second rewrite allowed',
  "if (!allowRewrite) reason = 'already acknowledged or in progress in this run';\n  else if",
  'if'
);
replace(
  ackModule,
  'substitution instead of deletion',
  'delete service.default_environment.script.last_deployed_from;',
  "service.default_environment.script.last_deployed_from = 'cf_cli';"
);
replace(
  ackModule,
  'read failure acknowledged',
  "reason = 'history read';",
  'reason = undefined;'
);
replace(
  gateModule,
  'gate allows a rewrite on every services read',
  'allowRewrite: claim,',
  'allowRewrite: true,'
);
replace(
  gateModule,
  'gate reads with the cf User-Agent',
  "'user-agent': GATE_READ_USER_AGENT,",
  "'user-agent': userAgent,"
);
replace(
  ackModule,
  'version id matched by prefix',
  'canonicalDeploymentId(versions[0]?.version_id) === ACK_VERSION_ID',
  'String(canonicalDeploymentId(versions[0]?.version_id)).startsWith(ACK_VERSION_ID.slice(0, 8))'
);
replace(
  gateModule,
  'overlapping claims allowed',
  'const claim = !acknowledged && !acknowledging;',
  'const claim = !acknowledged;'
);
replace(
  gateModule,
  'services path filter removed',
  'if (read && url.pathname === servicePath && result.status === 200) {',
  'if (read && result.status === 200) {'
);
replace(
  gateModule,
  'services status filter removed',
  'if (read && url.pathname === servicePath && result.status === 200) {',
  'if (read && url.pathname === servicePath) {'
);
replace(
  gateModule,
  'gate ignores its injected wall clock',
  'now: wallClock,',
  ''
);

const scratch = mkdtempSync(join(tmpdir(), 'gate-drive-ack-mutations-'));
try {
  const moduleHook = join(scratch, 'module-hook.mjs');
  writeFileSync(
    moduleHook,
    [
      "import { readFileSync } from 'node:fs';",
      "import { registerHooks } from 'node:module';",
      'const targets = JSON.parse(process.env.GATE_MUTATION_TARGETS);',
      'registerHooks({',
      '  load(url, context, nextLoad) {',
      '    if (Object.hasOwn(targets, url))',
      "      return { format: 'module', shortCircuit: true, source: readFileSync(targets[url], 'utf8') };",
      '    return nextLoad(url, context);',
      '  },',
      '});',
      '',
    ].join('\n')
  );
  const targets = Object.fromEntries(
    [ackModule, gateModule].map((name) => [
      pathToFileURL(join(root, name)).href,
      join(scratch, name),
    ])
  );
  const reset = () => {
    for (const name of [ackModule, gateModule])
      writeFileSync(join(scratch, name), sources[name]);
  };
  const runTest = () =>
    spawnSync(
      process.execPath,
      [
        '--import',
        pathToFileURL(moduleHook).href,
        '--test',
        '--test-reporter=tap',
        join(root, ackTest),
      ],
      {
        cwd: join(root, '..', '..'),
        env: {
          HOME: scratch,
          TMPDIR: scratch,
          PATH: process.env.PATH,
          GATE_MUTATION_TARGETS: JSON.stringify(targets),
        },
        timeout: 120_000,
        maxBuffer: 8 * 1024 * 1024,
        encoding: 'utf8',
      }
    );
  reset();
  assert.equal(runTest().status, 0, `Unmodified ${ackTest} must pass`);
  const rows = [];
  for (const mutant of mutants) {
    reset();
    assert.notEqual(mutant.source, sources[mutant.module], mutant.label);
    writeFileSync(join(scratch, mutant.module), mutant.source);
    const result = runTest();
    assert.equal(result.error, undefined, `Subprocess failed: ${mutant.label}`);
    const failedTests =
      result.status === 0
        ? []
        : [...result.stdout.matchAll(/^not ok \d+ - (.+)$/gmu)].map(
            (m) => m[1]
          );
    assert.ok(failedTests.length > 0, `Mutation survived: ${mutant.label}`);
    rows.push({ guard: mutant.label, result: 'killed', failedTests });
  }
  const report = {
    baseline: 'passed',
    total: rows.length,
    killed: rows.length,
    survivors: 0,
    rows,
  };
  if (values.out)
    writeFileSync(resolve(values.out), `${JSON.stringify(report, null, 2)}\n`, {
      mode: 0o600,
    });
  for (const row of rows)
    console.log(`${row.guard} | ${row.result} | ${row.failedTests.join('; ')}`);
  console.log(
    JSON.stringify({
      baseline: report.baseline,
      killed: report.killed,
      survivors: report.survivors,
      ...(values.out ? { out: resolve(values.out) } : {}),
    })
  );
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
