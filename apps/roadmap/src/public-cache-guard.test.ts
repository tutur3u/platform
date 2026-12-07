import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  PRIVATE_SESSION_MODULES,
  personalizationFindings,
  privateImportViolations,
  STAFF_ROUTE_MODULES,
  scanRoadmapSource,
} from '@tuturuuu/roadmap-core/public-cache-guard.ts';

test('D79: the public-cache guard finds session reads in every form and file type', () => {
  const forms = {
    'multi-line import':
      "import {\n  getSession,\n} from '@tuturuuu/auth/session';",
    'import() with options':
      "const m = await import('@tuturuuu/auth/session', { with: {} });",
    'query suffix': "import { getSession } from '@tuturuuu/auth/session?raw';",
    'hash suffix': "import { getSession } from '@tuturuuu/auth/session#x';",
    'subpath import': "import { getSession } from '#app/session';",
    'multi-line header read':
      "const c = request\n  .headers\n  .get('cookie');",
    'multi-line property read': 'const jar = document\n  .cookie;',
  };
  for (const [form, source] of Object.entries(forms))
    assert.equal(personalizationFindings(source).length, 1, form);
  assert.equal(
    personalizationFindings('const a = 1;\nconst c = request\n  .cookie;')[0]
      ?.line,
    2
  );
  const root = mkdtempSync(join(tmpdir(), 'roadmap-session-reads-'));
  try {
    const files = [
      'a.js',
      'b.jsx',
      'c.mjs',
      'd.cjs',
      'e.mts',
      'f.cts',
      'g.ts',
      'h.tsx',
    ];
    for (const name of [...files, 'skip.test.mjs', 'notes.md'])
      writeFileSync(
        join(root, name),
        "const c = request.headers.get('cookie');\n"
      );
    assert.deepEqual(
      scanRoadmapSource(root)
        .map((finding) => finding.path)
        .sort(),
      files
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('D79: imports from outside the scan root and package subpaths are checked by name', () => {
  const root = mkdtempSync(join(tmpdir(), 'roadmap-escaping-imports-'));
  try {
    mkdirSync(join(root, 'src/routes'), { recursive: true });
    mkdirSync(join(root, 'src/pulse'));
    const src = join(root, 'src');
    writeFileSync(join(src, 'day-plan-loader.ts'), 'export const x = 1;\n');
    writeFileSync(
      join(src, 'routes/day-plan.tsx'),
      "import { x } from '../day-plan-loader';\n"
    );
    writeFileSync(
      join(src, 'routes/vi_.day-plan.tsx'),
      "import { x } from '../day-plan-loader';\n"
    );
    const leaks = {
      // A relative path that climbs out of the scan root.
      'pulse/escape-loader.tsx':
        "import { x } from '../../../app/src/day-plan-loader';\n",
      'pulse/escape-route.tsx':
        "import { Route } from '../../../app/src/routes/day-plan';\n",
      // Package subpath imports start with '#'.
      'pulse/subpath-loader.tsx':
        "import { x } from '#roadmap/day-plan-loader';\n",
      'pulse/subpath-route.tsx': "import { Route } from '#/routes/day-plan';\n",
    };
    for (const [path, source] of Object.entries(leaks))
      writeFileSync(join(src, path), source);
    assert.deepEqual(
      privateImportViolations(src)
        .map((violation) => violation.split(' ')[0])
        .sort(),
      Object.keys(leaks).sort()
    );
    // With no importers allowed, even a file at a staff route's path may not
    // import a private module (the roadmap-core scan).
    assert.deepEqual(
      privateImportViolations(
        src,
        PRIVATE_SESSION_MODULES,
        STAFF_ROUTE_MODULES,
        new Set()
      )
        .map((violation) => violation.split(' ')[0])
        .filter((file) => file.startsWith('routes/'))
        .sort(),
      ['routes/day-plan.tsx', 'routes/vi_.day-plan.tsx']
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
