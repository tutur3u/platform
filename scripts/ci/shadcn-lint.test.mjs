import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  BASELINE_PATH,
  CONFIG_PATH,
  ROOT,
  RULES,
  SCAN_ROOTS,
  compare,
  normalizeRuleCode,
  parseOxlintOutput,
  readBaseline,
  scan,
  shrinkBaseline,
  totals,
  validateBaseline,
} from './shadcn-lint.mjs';

test('normalizeRuleCode maps Oxlint and ESLint shadcn rule ids and ignores other plugins', () => {
  assert.equal(normalizeRuleCode('shadcn(no-restyle)'), 'shadcn/no-restyle');
  assert.equal(
    normalizeRuleCode('shadcn/no-raw-colors'),
    'shadcn/no-raw-colors'
  );
  assert.equal(normalizeRuleCode('eslint(no-unused-vars)'), null);
  assert.equal(normalizeRuleCode('unicorn(no-useless-spread)'), null);
  assert.equal(normalizeRuleCode(null), null);
});

test('parseOxlintOutput counts shadcn diagnostics per relative file and rule', () => {
  const payload = JSON.stringify({
    diagnostics: [
      {
        code: 'shadcn(no-restyle)',
        filename: 'apps/web/src/components/Demo.tsx',
        message: '"p-4" is not allowed on <Button>',
        labels: [{ span: { line: 12, column: 20 } }],
      },
      {
        code: 'shadcn(no-restyle)',
        filename: 'apps/web/src/components/Demo.tsx',
        message: '"rounded-full" is not allowed on <Button>',
        labels: [{ span: { line: 12, column: 24 } }],
      },
      {
        code: 'shadcn(no-raw-colors)',
        filename: 'packages/ui/src/components/ui/demo.tsx',
        message: '"bg-pink-500" is a raw color',
        labels: [{ span: { line: 4, column: 10 } }],
      },
    ],
  });
  const { counts, details } = parseOxlintOutput(payload);
  assert.deepEqual(counts, {
    'apps/web/src/components/Demo.tsx': {
      'shadcn/no-restyle': 2,
    },
    'packages/ui/src/components/ui/demo.tsx': {
      'shadcn/no-raw-colors': 1,
    },
  });
  assert.equal(
    details['apps/web/src/components/Demo.tsx']['shadcn/no-restyle'][0].line,
    12
  );
});

test('compare flags regressions and shrinkBaseline only lowers counts', () => {
  const baseline = {
    'apps/web/src/components/A.tsx': {
      'shadcn/no-restyle': 3,
      'shadcn/no-inline-styles': 1,
    },
    'packages/ui/src/components/ui/b.tsx': {
      'shadcn/no-arbitrary-values': 2,
    },
  };
  const current = {
    'apps/web/src/components/A.tsx': {
      'shadcn/no-restyle': 1,
      'shadcn/no-inline-styles': 2,
    },
    'apps/web/src/components/New.tsx': {
      'shadcn/no-raw-colors': 1,
    },
  };
  const { regressions, shrinkable } = compare(current, baseline);
  assert.deepEqual(
    regressions.map((r) => [r.path, r.rule, r.count, r.allowed]),
    [
      ['apps/web/src/components/A.tsx', 'shadcn/no-inline-styles', 2, 1],
      ['apps/web/src/components/New.tsx', 'shadcn/no-raw-colors', 1, 0],
    ]
  );
  assert.deepEqual(shrinkable, [
    {
      path: 'apps/web/src/components/A.tsx',
      rule: 'shadcn/no-restyle',
      count: 1,
      allowed: 3,
    },
    {
      path: 'packages/ui/src/components/ui/b.tsx',
      rule: 'shadcn/no-arbitrary-values',
      count: 0,
      allowed: 2,
    },
  ]);
  assert.deepEqual(shrinkBaseline(current, baseline), {
    'apps/web/src/components/A.tsx': {
      'shadcn/no-inline-styles': 1,
      'shadcn/no-restyle': 1,
    },
  });
});

test('baseline lists only scoped sources, known rules and exact totals', () => {
  const raw = JSON.parse(readFileSync(join(ROOT, BASELINE_PATH), 'utf8'));
  for (const [filePath, byRule] of Object.entries(raw.files)) {
    assert.ok(
      SCAN_ROOTS.some((root) => filePath.startsWith(`${root}/`)),
      `${filePath}: outside SCAN_ROOTS`
    );
    for (const [rule, count] of Object.entries(byRule)) {
      assert.ok(rule in RULES, `${filePath}: unknown rule ${rule}`);
      assert.ok(
        Number.isInteger(count) && count > 0,
        `${filePath}: ${rule} count must be positive integer`
      );
    }
  }
  assert.deepEqual(raw.totals, totals(raw.files));
});

test('the shared desktop source stays covered by shadcn lint', () => {
  const { ignorePatterns } = JSON.parse(
    readFileSync(join(ROOT, CONFIG_PATH), 'utf8')
  );
  assert.ok(ignorePatterns.includes('apps/lumen/app/**'));
  assert.ok(
    !ignorePatterns.some((pattern) => pattern.startsWith('apps/desktop/'))
  );
});

test('live @shadcn/lint config catches restyle, raw color, arbitrary value and inline style violations', () => {
  const scratchDir = mkdtempSync(
    join(ROOT, 'apps/web/src/.shadcn-lint-check-')
  );
  try {
    const file = join(scratchDir, 'Probe.tsx');
    writeFileSync(
      file,
      [
        'import { Button } from "@tuturuuu/ui/button";',
        'export function Probe() {',
        '  return (',
        '    <Button className="bg-pink-500 p-[13px]" style={{ color: "red" }}>',
        '      Probe',
        '    </Button>',
        '  );',
        '}',
        '',
      ].join('\n')
    );
    const { counts } = scan(ROOT, [file], CONFIG_PATH);
    const entries = Object.values(counts)[0] ?? {};
    assert.ok(entries['shadcn/no-restyle'] >= 1, JSON.stringify(counts));
    assert.ok(entries['shadcn/no-raw-colors'] >= 1, JSON.stringify(counts));
    assert.ok(
      entries['shadcn/no-arbitrary-values'] >= 1,
      JSON.stringify(counts)
    );
    assert.ok(entries['shadcn/no-inline-styles'] >= 1, JSON.stringify(counts));
    const { regressions } = compare(counts, readBaseline(ROOT));
    assert.ok(
      regressions.length >= 4,
      `expected ratchet regressions for live probe violations: ${JSON.stringify(regressions)}`
    );
  } finally {
    rmSync(scratchDir, { recursive: true, force: true });
  }
});

test('validateBaseline rejects stale totals, invalid paths, unknown rules and non-positive counts', () => {
  const validFiles = {
    'apps/web/src/components/Demo.tsx': {
      'shadcn/no-restyle': 2,
    },
  };
  assert.deepEqual(
    validateBaseline({
      totals: { 'shadcn/no-restyle': 2 },
      files: validFiles,
    }),
    validFiles
  );
  assert.throws(
    () =>
      validateBaseline({
        totals: { 'shadcn/no-restyle': 3 },
        files: validFiles,
      }),
    /totals do not match files/
  );
  assert.deepEqual(
    validateBaseline(
      {
        totals: { 'shadcn/no-restyle': 3 },
        files: validFiles,
      },
      { checkTotals: false }
    ),
    validFiles
  );
  assert.throws(
    () =>
      validateBaseline({
        totals: { 'shadcn/no-restyle': 1 },
        files: { 'scripts/demo.tsx': { 'shadcn/no-restyle': 1 } },
      }),
    /outside SCAN_ROOTS/
  );
  assert.throws(
    () =>
      validateBaseline({
        totals: { 'shadcn/unknown': 1 },
        files: { 'apps/web/src/a.tsx': { 'shadcn/unknown': 1 } },
      }),
    /unknown rule/
  );
  assert.throws(
    () =>
      validateBaseline({
        totals: { 'shadcn/no-restyle': 0 },
        files: { 'apps/web/src/a.tsx': { 'shadcn/no-restyle': 0 } },
      }),
    /positive integer/
  );
});

test('scan output fails closed when diagnostics are missing or unexpected', () => {
  assert.throws(() => parseOxlintOutput('{}'), /missing diagnostics/);
  assert.throws(
    () =>
      parseOxlintOutput(
        JSON.stringify({ diagnostics: [{ message: 'parser failure' }] })
      ),
    /Unexpected Oxlint diagnostic: parser failure/
  );
});
