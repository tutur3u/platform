import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  personalizationFindings,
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
