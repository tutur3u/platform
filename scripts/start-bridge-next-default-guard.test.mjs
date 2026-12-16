import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { evaluateNextDefaultGuard } from './start-bridge-next-default-guard.mjs';

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..'
);

function writeFixtureApp(root, name, { scripts, files = {} }) {
  const appDir = path.join(root, 'apps', name);
  fs.mkdirSync(appDir, { recursive: true });
  fs.writeFileSync(
    path.join(appDir, 'package.json'),
    JSON.stringify({ name: `@tuturuuu/${name}`, scripts }, null, 2)
  );
  fs.writeFileSync(path.join(appDir, 'void.config.ts'), 'export default {};\n');
  for (const [relPath, content] of Object.entries(files)) {
    const absPath = path.join(appDir, relPath);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, content);
  }
}

test('all web apps honor the Start/Void default build and shrink-only Next import allowlists', () => {
  const { apps, errors } = evaluateNextDefaultGuard(REPO_ROOT);
  assert.ok(apps.length >= 30, `expected >= 30 web apps, found ${apps.length}`);
  assert.deepEqual(errors, []);
});

test('guard passes on a clean Start/Void app using @tuturuuu/start-bridge/next/*', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'next-default-guard-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  writeFixtureApp(root, 'alpha', {
    scripts: {
      build: 'vp build --configLoader runner',
      deploy: 'cf workers deploy',
    },
    files: {
      'src/page.tsx': [
        "import { redirect } from '@tuturuuu/start-bridge/next/navigation';",
        "import type { Metadata } from '@tuturuuu/start-bridge/next';",
        '// Comments mentioning next/navigation or "next/server" do not trigger.',
        'export const metadata: Metadata = { title: "alpha" };',
        'export default function Page() { return redirect("/home"); }',
        '',
      ].join('\n'),
    },
  });

  const { errors } = evaluateNextDefaultGuard(root, {
    buildAllowlist: [],
    importAllowlist: [],
  });
  assert.deepEqual(errors, []);
});

test('guard fails when a non-allowlisted app uses next build, vercel deploy, or direct next/* imports', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'next-default-guard-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  writeFixtureApp(root, 'broken-build', {
    scripts: { build: 'next build --turbopack' },
  });
  writeFixtureApp(root, 'broken-deploy', {
    scripts: {
      build: 'vp build --configLoader runner',
      deploy: 'vercel deploy --prod',
    },
  });
  writeFixtureApp(root, 'broken-import', {
    scripts: { build: 'vp build --configLoader runner' },
    files: {
      'src/app/page.tsx':
        "import { useRouter } from 'next/navigation';\nexport default useRouter;\n",
    },
  });

  const { errors } = evaluateNextDefaultGuard(root, {
    buildAllowlist: [],
    importAllowlist: [],
  });
  assert.equal(errors.length, 3);
  assert.match(errors[0], /apps\/broken-build.*Start\/Void/u);
  assert.match(errors[1], /apps\/broken-deploy.*next or vercel/u);
  assert.match(errors[2], /apps\/broken-import.*next\/navigation/u);
});

test('guard fails when an allowlisted app no longer needs its build or import allowlist entry', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'next-default-guard-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  writeFixtureApp(root, 'flipped', {
    scripts: { build: 'vp build --configLoader runner' },
    files: {
      'src/app/page.tsx':
        "import { headers } from '@tuturuuu/start-bridge/next/headers';\nexport default headers;\n",
    },
  });

  const { errors } = evaluateNextDefaultGuard(root, {
    buildAllowlist: ['flipped'],
    importAllowlist: ['flipped'],
  });
  assert.equal(errors.length, 2);
  assert.match(
    errors[0],
    /apps\/flipped.*delete 'flipped' from NEXT_DEFAULT_BUILD_ALLOWLIST/u
  );
  assert.match(
    errors[1],
    /apps\/flipped.*delete 'flipped' from DIRECT_NEXT_IMPORT_ALLOWLIST/u
  );
});
