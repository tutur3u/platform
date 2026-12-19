// Prove that each reconciled-refusal condition, and its wiring into the
// receipt, the history walk and the candidate gate, is refused by its own
// tests. Tracked sources stay unmodified: a load hook serves the mutated copy
// of one module at a time.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const unitTests = join(root, 'wave1-native-reconciled-refusal.test.mjs');
const wiringTests = join(
  root,
  'wave1-native-reconciled-refusal-wiring.test.mjs'
);
const authorityTests = join(root, 'wave1-native-reconciled-authority.test.mjs');
const read = (name) => readFileSync(join(root, name), 'utf8');
const resolutionModule = 'wave1-native-production-resolution.mjs';
const historyModule = 'wave1-native-production-history.mjs';
const receiptModule = 'wave1-native-publication-receipt.mjs';
const candidateModule = 'wave1-native-candidate.mjs';
const source = read(resolutionModule);

function conjunctsOf(matcher) {
  const fnStart = source.indexOf(`export function ${matcher}(`);
  const start = source.indexOf('  return (', fnStart);
  const end = source.indexOf('\n  );', start);
  assert.ok(
    fnStart > 0 && start > fnStart && end > start,
    `${matcher} must exist`
  );
  const parts = [];
  const body = source.slice(start + '  return ('.length, end);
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
  return parts.map((conjunct, index) => ({
    label: `${matcher} conjunct ${index + 1}: ${conjunct.replace(/\s+/gu, ' ')}`,
    module: resolutionModule,
    mutated: `${source.slice(0, start)}  return (\n    ${parts
      .map((part, i) => (i === index ? 'true' : part))
      .join(' &&\n    ')}${source.slice(end)}`,
  }));
}

const replaceOnce = (name, find, replacement) => {
  const text = read(name);
  assert.equal(text.split(find).length, 2, `Unique anchor: ${find}`);
  return text.replace(find, replacement);
};

const resolutionConjuncts = conjunctsOf('matchesReconciledRefusalResolution');
const versionConjuncts = conjunctsOf('matchesReconciledRefusalVersion');
const authorityConjuncts = conjunctsOf('hasReconciledAuthority');
assert.equal(
  resolutionConjuncts.length,
  26,
  'Update the inventory when the matcher changes'
);
assert.equal(
  authorityConjuncts.length,
  3,
  'Update the inventory when the matcher changes'
);
assert.equal(
  versionConjuncts.length,
  14,
  'Update the inventory when the matcher changes'
);

const mutations = [
  ...resolutionConjuncts,
  ...versionConjuncts,
  ...authorityConjuncts,
  {
    label: 'authority accepts the id inside another token',
    module: resolutionModule,
    mutated: replaceOnce(
      resolutionModule,
      "    .split(/[\\s,;()]+/u)\n    .map((token) => token.replace(/[.:]+$/u, ''))\n    .includes(id);",
      '    .includes(id);'
    ),
  },
  {
    label: 'one ACK id stands in for both approvals',
    module: resolutionModule,
    mutated: replaceOnce(
      resolutionModule,
      '        !sameAck(resolution.restoreAckId, resolution.deskAckId) &&\n',
      ''
    ),
  },
  {
    label: 'ACK ids differing only in case count as two approvals',
    module: resolutionModule,
    mutated: replaceOnce(
      resolutionModule,
      'const sameAck = (a, b) => a.toLowerCase() === b.toLowerCase();',
      'const sameAck = (a, b) => a === b;'
    ),
  },
  {
    label: 'a kept candidate may name a restore ACK',
    module: resolutionModule,
    mutated: replaceOnce(
      resolutionModule,
      "      ? !Object.hasOwn(resolution, 'restoreAckId')\n",
      '      ? true\n'
    ),
  },
  {
    label: 'a 1-character ACK id is refused',
    module: resolutionModule,
    mutated: replaceOnce(
      resolutionModule,
      '(?:[A-Za-z0-9._:-]{0,126}[A-Za-z0-9_-])?$/u;',
      '(?:[A-Za-z0-9._:-]{0,126}[A-Za-z0-9_-])$/u;'
    ),
  },
  {
    label: 'an ACK id may start with an underscore',
    module: resolutionModule,
    mutated: replaceOnce(
      resolutionModule,
      'const ackId = /^[A-Za-z0-9](?:',
      'const ackId = /^[A-Za-z0-9_](?:'
    ),
  },
  {
    label: 'authority cites ids ignoring case',
    module: resolutionModule,
    mutated: replaceOnce(
      resolutionModule,
      '    .includes(id);',
      '    .some((token) => token.toLowerCase() === id.toLowerCase());'
    ),
  },
  {
    label: 'authority strips brackets and backquotes from words',
    module: resolutionModule,
    mutated: replaceOnce(
      resolutionModule,
      ".map((token) => token.replace(/[.:]+$/u, ''))",
      ".map((token) => token.replace(/[.:]+$/u, '').replace(/^[[`]+|[\\]`]+$/gu, ''))"
    ),
  },
  {
    label: 'authority skips the restore ACK for an unknown serving value',
    module: resolutionModule,
    mutated: replaceOnce(
      resolutionModule,
      "    (resolution.serving === 'candidate'\n",
      "    (resolution.serving !== 'rollback'\n"
    ),
  },
  {
    label: 'authority accepts a non-string authority',
    module: resolutionModule,
    mutated: replaceOnce(
      resolutionModule,
      "  typeof text === 'string' &&\n  text\n",
      '  text\n'
    ),
  },
  {
    label: 'authority accepts any id shape',
    module: resolutionModule,
    mutated: replaceOnce(
      resolutionModule,
      'const ackId = /^[A-Za-z0-9](?:[A-Za-z0-9._:-]{0,126}[A-Za-z0-9_-])?$/u;',
      'const ackId = /./u;'
    ),
  },
  {
    label: 'kept candidate needs no candidate binding',
    module: resolutionModule,
    mutated: replaceOnce(resolutionModule, '    candidate &&\n', ''),
  },
  {
    label: 'rollback settlement ignores the receipt split',
    module: resolutionModule,
    mutated: replaceOnce(
      resolutionModule,
      '      canonicalDeploymentId(resolution.versionId) &&\n    receiptMatchesSplit(receipt, live);',
      '      canonicalDeploymentId(resolution.versionId);'
    ),
  },
  {
    label: 'baseline takes the first of several records',
    module: resolutionModule,
    mutated: replaceOnce(
      resolutionModule,
      "  assert.equal(\n    matched.length,\n    1,\n    'Ambiguous reconciled refusal records; owner reconciliation required'\n  );\n",
      ''
    ),
  },
  {
    label: 'baseline names the candidate SHA for a restored rollback',
    module: resolutionModule,
    mutated: replaceOnce(
      resolutionModule,
      "  if (resolution.serving === 'candidate')\n    return { versionId, sha: context.receipt.sha };",
      '  return { versionId, sha: context.receipt.sha };'
    ),
  },
  {
    label: 'candidate gate drops the reconciled version pin',
    module: resolutionModule,
    mutated: replaceOnce(
      resolutionModule,
      '  const { reconciledRecord } = context;',
      '  const reconciledRecord = undefined;'
    ),
  },
  {
    label: 'candidate gate accepts a record outside the reviewed list',
    module: resolutionModule,
    mutated: replaceOnce(
      resolutionModule,
      ' && resolutions.includes(reconciledRecord)',
      ''
    ),
  },
  {
    label: 'candidate gate pins every reviewed record',
    module: resolutionModule,
    mutated: replaceOnce(
      resolutionModule,
      '  const { reconciledRecord } = context;\n  if (reconciledRecord !== undefined && resolutions.includes(reconciledRecord))',
      '  for (const reconciledRecord of resolutions)'
    ),
  },
  {
    label: 'candidate gate ignores the record the walk matched',
    module: candidateModule,
    mutated: replaceOnce(
      candidateModule,
      '    deployments,\n    reconciledRecord,\n  });',
      '    deployments,\n  });'
    ),
  },
  {
    label: 'history walk does not report the matched record',
    module: historyModule,
    mutated: replaceOnce(
      historyModule,
      '        onReconciledRecord?.(reconciledRecord);\n',
      ''
    ),
  },
  {
    label: 'history walk skips reconciled records',
    module: historyModule,
    mutated: replaceOnce(
      historyModule,
      '      if (reconciledRecord !== undefined) {',
      '      if (false) {'
    ),
  },
  {
    label: 'history walk continues past a reconciled record',
    module: historyModule,
    mutated: replaceOnce(
      historyModule,
      '        return reconciled.sha === undefined ? confirmedRestore : reconciled;',
      '        continue;'
    ),
  },
  {
    label: 'history walk names an unproven SHA',
    module: historyModule,
    mutated: replaceOnce(
      historyModule,
      '        return reconciled.sha === undefined ? confirmedRestore : reconciled;',
      '        return reconciled;'
    ),
  },
  {
    label: 'history walk ends without seeing this run',
    module: historyModule,
    mutated: replaceOnce(
      historyModule,
      '      if (reconciledRecord !== undefined) {\n        assertCurrentSeen();\n',
      '      if (reconciledRecord !== undefined) {\n'
    ),
  },
  {
    label: 'baseline accepts any serving SHA',
    module: resolutionModule,
    mutated: replaceOnce(
      resolutionModule,
      "  return /^[a-f0-9]{40}$/u.test(context.receipt.servingSha ?? '')",
      '  return context.receipt.servingSha'
    ),
  },
  {
    label: 'receipt keeps an unvalidated serving SHA',
    module: receiptModule,
    mutated: replaceOnce(
      receiptModule,
      '    if (split !== undefined) receipt.rollbackSplitFingerprint = split;\n    if (matches(record.servingSha, sourceSha))',
      '    if (split !== undefined) receipt.rollbackSplitFingerprint = split;\n    if (record.servingSha !== undefined)'
    ),
  },
  {
    label: 'rollback settlement may name the candidate',
    module: resolutionModule,
    mutated: replaceOnce(
      resolutionModule,
      "    resolution.serving === 'rollback' &&\n    canonicalDeploymentId(resolution.currentVersionId) !==\n      canonicalDeploymentId(resolution.versionId) &&",
      "    resolution.serving === 'rollback' &&"
    ),
  },
  {
    label: 'receipt keeps no proofs for refused restores',
    module: receiptModule,
    mutated: replaceOnce(
      receiptModule,
      "export const reconcilableStates = new Set(['rollback-refused', 'uncertain']);",
      'export const reconcilableStates = new Set([]);'
    ),
  },
  {
    label: 'receipt covers concurrent changes too',
    module: receiptModule,
    mutated: replaceOnce(
      receiptModule,
      "new Set(['rollback-refused', 'uncertain']);",
      "new Set(['rollback-refused', 'uncertain', 'concurrent-change']);"
    ),
  },
  {
    label: 'receipt drops the rollback split proof',
    module: receiptModule,
    mutated: replaceOnce(
      receiptModule,
      '    if (split !== undefined) receipt.rollbackSplitFingerprint = split;\n',
      ''
    ),
  },
];

const scratch = mkdtempSync(join(tmpdir(), 'wave1-reconciled-mutations-'));
try {
  const hook = join(scratch, 'hook.mjs');
  const replacement = join(scratch, 'mutated.mjs');
  writeFileSync(
    hook,
    [
      "import { readFileSync } from 'node:fs';",
      "import { registerHooks } from 'node:module';",
      'const { WAVE1_MUTATION_URL, WAVE1_MUTATION_FILE } = process.env;',
      'registerHooks({',
      '  load(url, context, nextLoad) {',
      '    if (url === WAVE1_MUTATION_URL)',
      "      return { format: 'module', shortCircuit: true, source: readFileSync(WAVE1_MUTATION_FILE, 'utf8') };",
      '    return nextLoad(url, context);',
      '  },',
      '});',
      '',
    ].join('\n')
  );
  // The wiring test runs a child; NODE_OPTIONS carries the mutation hook into
  // it, beneath that child's own resolution-list hook.
  const failuresWith = (module, text) => {
    writeFileSync(replacement, text);
    const result = spawnSync(
      process.execPath,
      ['--test', '--test-reporter=tap', unitTests, authorityTests, wiringTests],
      {
        cwd: join(root, '../..'),
        env: {
          HOME: scratch,
          TMPDIR: scratch,
          PATH: dirname(process.execPath),
          NODE_OPTIONS: `--import=${pathToFileURL(hook).href}`,
          WAVE1_MUTATION_URL: pathToFileURL(join(root, module)).href,
          WAVE1_MUTATION_FILE: replacement,
        },
        timeout: 240_000,
        maxBuffer: 16 * 1024 * 1024,
        encoding: 'utf8',
      }
    );
    assert.equal(result.error, undefined, 'Mutation subprocess failed');
    const failures = [...result.stdout.matchAll(/^not ok \d+ - (.+)$/gmu)].map(
      (match) => match[1]
    );
    assert.equal(result.status === 0, failures.length === 0, result.stderr);
    return failures;
  };
  assert.deepEqual(
    failuresWith(resolutionModule, source),
    [],
    'Unmodified tests must pass before mutation'
  );
  const survivors = [];
  for (const { label, module, mutated } of mutations) {
    const failures = failuresWith(module, mutated);
    if (failures.length === 0) survivors.push(label);
    console.log(
      `${failures.length ? 'killed' : 'SURVIVED'} ${label}${failures.length ? ` by ${failures[0]}` : ''}`
    );
  }
  console.log(
    JSON.stringify({
      baseline: 'passed',
      mutants: mutations.length,
      survivors: survivors.length,
    })
  );
  assert.deepEqual(survivors, [], 'Mutations survived');
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
