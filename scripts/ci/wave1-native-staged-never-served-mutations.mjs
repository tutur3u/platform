// Prove that each staged-never-served condition, and its wiring into the
// candidate gate, is refused by its own test. Tracked sources stay unmodified:
// a load hook serves the mutated copy of one module at a time.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const testFile = join(
  root,
  'wave1-native-production-staged-never-served.test.mjs'
);
const read = (name) => readFileSync(join(root, name), 'utf8');
const resolutionModule = 'wave1-native-production-resolution.mjs';
const candidateModule = 'wave1-native-candidate.mjs';
const productionModule = 'wave1-native-production.mjs';
const matcher = 'matchesStagedNeverServedVersion';
const source = read(resolutionModule);

const fnStart = source.indexOf(`export function ${matcher}(`);
const start = source.indexOf('  return (', fnStart);
const end = source.indexOf('\n  );', start);
assert.ok(
  fnStart > 0 && start > fnStart && end > start,
  `${matcher} must exist`
);
// Split the return expression at its top-level `&&` only.
const conjuncts = [];
const body = source.slice(start + '  return ('.length, end);
let depth = 0;
let from = 0;
for (let i = 0; i < body.length; i += 1) {
  if ('([{'.includes(body[i])) depth += 1;
  else if (')]}'.includes(body[i])) depth -= 1;
  else if (depth === 0 && body.startsWith('&&', i)) {
    conjuncts.push(body.slice(from, i).trim());
    from = i + 2;
    i += 1;
  }
}
conjuncts.push(body.slice(from).trim());
assert.equal(
  conjuncts.length,
  14,
  'Update the staged-never-served mutation inventory when the matcher changes'
);

const replaceOnce = (name, find, replacement) => {
  const text = read(name);
  assert.equal(text.split(find).length, 2, `Unique anchor: ${find}`);
  return text.replace(find, replacement);
};
const matcherReturns = (value) =>
  `${source.slice(0, start)}  return ${value};${source.slice(end + '\n  );'.length)}`;

const mutations = [
  ...conjuncts.map((conjunct, index) => ({
    label: `conjunct ${index + 1}: ${conjunct.replace(/\s+/gu, ' ')}`,
    module: resolutionModule,
    mutated: `${source.slice(0, start)}  return (\n    ${conjuncts
      .map((part, i) => (i === index ? 'true' : part))
      .join(' &&\n    ')}${source.slice(end)}`,
    killer: `staged-never-served version ${String(index + 1).padStart(2, '0')}:`,
  })),
  {
    label: 'matcher always matches',
    module: resolutionModule,
    mutated: matcherReturns('true'),
    killer: 'staged-never-served candidate: a second newer inactive version',
  },
  {
    label: 'matcher never matches',
    module: resolutionModule,
    mutated: matcherReturns('false'),
    killer: 'staged-never-served candidate: the pinned version is admitted',
  },
  {
    label: 'record checked by assertResolvedVersionsAbsent',
    module: resolutionModule,
    mutated: replaceOnce(
      resolutionModule,
      "  'refused-before-write',\n]);",
      "  'refused-before-write',\n  'staged-never-served',\n]);"
    ),
    killer: 'staged-never-served version: the hosted version does not trip',
  },
  {
    label: 'candidate gate ignores the exemption',
    module: candidateModule,
    mutated: replaceOnce(
      candidateModule,
      '\n      .filter((id) => !pinnedOrphans.has(id))',
      ''
    ),
    killer: 'staged-never-served candidate: the pinned version is admitted',
  },
  {
    label: 'candidate gate exempts the version as a current match',
    module: candidateModule,
    mutated: replaceOnce(
      candidateModule,
      '    ...inactiveMatches,\n    ...newerInactive',
      '    ...inactiveMatches.filter((id) => !pinnedOrphans.has(id)),\n    ...newerInactive'
    ),
    killer: 'staged-never-served candidate: the staged source published again',
  },
  {
    label: 'call site drops the repository',
    module: productionModule,
    mutated: replaceOnce(
      productionModule,
      '        repository: env.GITHUB_REPOSITORY,\n        app,',
      '        app,'
    ),
    killer: 'staged-never-served preflight: the next calendar dispatch',
  },
];

const scratch = mkdtempSync(join(tmpdir(), 'wave1-staged-mutations-'));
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
  const failuresWith = (module, text) => {
    writeFileSync(replacement, text);
    const result = spawnSync(
      process.execPath,
      [
        '--import',
        pathToFileURL(hook).href,
        '--test',
        '--test-reporter=tap',
        testFile,
      ],
      {
        cwd: join(root, '../..'),
        env: {
          HOME: scratch,
          TMPDIR: scratch,
          PATH: dirname(process.execPath),
          WAVE1_MUTATION_URL: pathToFileURL(join(root, module)).href,
          WAVE1_MUTATION_FILE: replacement,
        },
        timeout: 120_000,
        maxBuffer: 8 * 1024 * 1024,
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
  for (const { label, module, mutated, killer } of mutations) {
    assert.ok(
      failuresWith(module, mutated).some((name) => name.startsWith(killer)),
      `Mutation survived: ${label}`
    );
    console.log(`killed ${label}`);
  }
  console.log(
    JSON.stringify({
      baseline: 'passed',
      killed: mutations.length,
      survivors: 0,
    })
  );
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
