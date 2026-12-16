// Single-condition mutation proof for the upload gate's User-Agent check and
// its script-API acknowledgement, without editing tracked source.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { out: { type: 'string' } } });
assert.ok(values.out, '--out is required');
const root = dirname(fileURLToPath(import.meta.url));
const ackModule = 'satellite-upload-gate-ack.mjs';
const gateModule = 'satellite-upload-gate.mjs';
const ackTest = 'satellite-upload-gate-ack.test.mjs';
const gateTest = 'satellite-upload-gate.test.mjs';
const sources = {
  [ackModule]: readFileSync(join(root, ackModule), 'utf8'),
  [gateModule]: readFileSync(join(root, gateModule), 'utf8'),
};

// Split a function's return expression at its top-level `&&` only.
function conjunctsOf(source, name) {
  const fnStart = source.indexOf(`export function ${name}(`);
  const start = source.indexOf('  return (', fnStart);
  const end = source.indexOf('\n  );', start);
  assert.ok(fnStart > 0 && start > fnStart && end > start, `${name} exists`);
  const body = source.slice(start + '  return ('.length, end);
  const parts = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < body.length; i += 1) {
    if ('([{'.includes(body[i])) depth += 1;
    else if (')]}'.includes(body[i])) depth -= 1;
    else if (depth === 0 && body.startsWith('&&', i)) {
      parts.push(body.slice(from, i).trim());
      from = i + 2;
      i += 1;
    }
  }
  parts.push(body.slice(from).trim());
  assert.equal(depth, 0, `${name} return expression is unbalanced`);
  return parts.map((part, index) => ({
    label: `${name} conjunct ${index + 1}: ${part.replace(/\s+/gu, ' ')}`,
    module: ackModule,
    tests: [ackTest],
    source: `${source.slice(0, start)}  return (\n    ${parts
      .map((p, i) => (i === index ? 'true' : p))
      .join(' &&\n    ')}${source.slice(end)}`,
  }));
}

const inventory = {
  isFlaggedService: 5,
  isAcknowledgeableVersion: 19,
  isPublisherMessage: 3,
};
const mutants = [];
for (const [name, count] of Object.entries(inventory)) {
  const parts = conjunctsOf(sources[ackModule], name);
  assert.equal(
    parts.length,
    count,
    `Update the ${name} mutation inventory when it changes`
  );
  mutants.push(...parts);
}

const replace = (module, tests, label, from, to) => {
  const source = sources[module];
  assert.equal(source.split(from).length, 2, `Unique anchor: ${label}`);
  mutants.push({ label, module, tests, source: source.replace(from, to) });
};
const ack = (label, from, to) => replace(ackModule, [ackTest], label, from, to);
ack(
  'substitution instead of deletion',
  'delete service.default_environment.script.last_deployed_from;',
  "service.default_environment.script.last_deployed_from = 'wrangler';"
);
ack(
  'a second rewrite allowed',
  "if (!allowRewrite)\n    outcome = { reason: 'already acknowledged or in progress in this run' };\n  else if",
  'if'
);
ack(
  'step summary audit dropped',
  'appendFileSync(summaryPath, `${line}\\n`);',
  ''
);
ack(
  'rewrite without a step summary',
  "else if (!summaryPath) outcome = { reason: 'no step summary for the audit' };\n  ",
  ''
);
ack(
  'window start bound moved one step',
  'createdAt >= ACK_WINDOW_START',
  'createdAt > ACK_WINDOW_START'
);
ack(
  'window end bound moved one step',
  'createdAt < ACK_WINDOW_END',
  'createdAt <= ACK_WINDOW_END'
);
ack(
  'window start removed',
  "const ACK_WINDOW_START = Date.parse('2026-11-30T00:00:00Z');",
  'const ACK_WINDOW_START = -Infinity;'
);
ack(
  'window end removed',
  "const ACK_WINDOW_END = Date.parse('2026-12-17T00:00:00Z');",
  'const ACK_WINDOW_END = Infinity;'
);
ack(
  'history read for an unflagged service',
  "if (service?.default_environment?.script?.last_deployed_from !== 'api')",
  'if (service === undefined)'
);
ack(
  'newest by list order, not number',
  'if (!newest || item.number > newest.number) newest = item;',
  'if (!newest) newest = item;'
);
ack(
  'duplicate newest number accepted',
  "if (newest && item.number === newest.number)\n      return { reason: 'version list' };",
  ''
);
ack(
  'version without a number accepted',
  "if (!Number.isSafeInteger(item.number)) return { reason: 'version list' };",
  ''
);
const gate = (label, tests, from, to) =>
  replace(gateModule, tests, label, from, to);
gate(
  'gate allows a rewrite on every services read',
  [ackTest],
  'allowRewrite: claim,',
  'allowRewrite: true,'
);
gate(
  'gate passes an unparseable services 200 through',
  [ackTest],
  '// An unparseable services 200, or an unwritable audit summary.\n          return refuse();',
  'outcome = { payload, acknowledged: false };'
);
gate(
  'gate reads history with the cf User-Agent',
  [ackTest],
  "'user-agent': GATE_READ_USER_AGENT,",
  "'user-agent': userAgent,"
);
gate(
  'gate rewrites a services read that is not 200',
  [ackTest, gateTest],
  'if (read && url.pathname === servicePath && result.status === 200) {',
  'if (read && url.pathname === servicePath) {'
);
gate(
  'inbound User-Agent not checked',
  [gateTest],
  "if (request.headers['user-agent'] !== userAgent) return refuse();",
  ''
);
gate(
  'cf User-Agent not forwarded',
  [gateTest],
  "const headers = new Headers({ 'user-agent': userAgent });",
  'const headers = new Headers();'
);

const scratch = mkdtempSync(join(tmpdir(), 'gate-ack-mutations-'));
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
  const runTest = (file) =>
    spawnSync(
      process.execPath,
      [
        '--import',
        pathToFileURL(moduleHook).href,
        '--test',
        '--test-reporter=tap',
        join(root, file),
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
  for (const file of [ackTest, gateTest]) {
    const baseline = runTest(file);
    assert.equal(baseline.status, 0, `Unmodified ${file} must pass`);
  }
  const rows = [];
  for (const mutant of mutants) {
    reset();
    assert.notEqual(mutant.source, sources[mutant.module], mutant.label);
    writeFileSync(join(scratch, mutant.module), mutant.source);
    const failedTests = [];
    for (const file of mutant.tests) {
      const result = runTest(file);
      assert.equal(
        result.error,
        undefined,
        `Subprocess failed: ${mutant.label}`
      );
      const failed = [...result.stdout.matchAll(/^not ok \d+ - (.+)$/gmu)].map(
        (m) => m[1]
      );
      if (result.status !== 0) failedTests.push(...failed);
    }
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
  writeFileSync(resolve(values.out), `${JSON.stringify(report, null, 2)}\n`, {
    mode: 0o600,
  });
  console.log(
    JSON.stringify({
      baseline: report.baseline,
      killed: report.killed,
      survivors: report.survivors,
      out: resolve(values.out),
    })
  );
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
