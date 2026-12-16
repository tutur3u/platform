import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  BARE_NEXT_EXPORT,
  DIRECT_BRIDGE_SPECIFIERS,
  OG_REPLACEMENT,
  rewriteAppNextImports,
  rewriteSource,
} from './rewrite-next-imports.mjs';

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..'
);

function createAppFixture(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rewrite-next-imports-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
  return dir;
}

test('every codemod target exists in packages/start-bridge/package.json exports', () => {
  const manifest = JSON.parse(
    fs.readFileSync(
      path.join(REPO_ROOT, 'packages/start-bridge/package.json'),
      'utf8'
    )
  );
  const targets = [
    BARE_NEXT_EXPORT,
    ...Object.values(DIRECT_BRIDGE_SPECIFIERS),
  ];
  for (const target of targets) {
    const subpath = `./${target.slice('@tuturuuu/start-bridge/'.length)}`;
    assert.ok(
      Object.hasOwn(manifest.exports, subpath),
      `Missing start-bridge export for ${target} (${subpath})`
    );
  }
});

test('rewrites server component redirect/notFound, root-params, metadata types, headers, server, cache, and client hooks', (t) => {
  const appDir = createAppFixture(t, {
    'package.json': JSON.stringify({
      name: '@tuturuuu/sample',
      dependencies: { '@tuturuuu/start-bridge': 'workspace:*' },
    }),
    'src/app/[locale]/page.tsx': [
      "import type { Metadata, MetadataRoute, Viewport } from 'next';",
      "import { headers } from 'next/headers';",
      "import { notFound, redirect } from 'next/navigation';",
      "import { locale as getRootLocale } from 'next/root-params';",
      "import { NextResponse } from 'next/server';",
      '',
      'export const metadata: Metadata = { title: "Sample" };',
      'export const viewport: Viewport = { width: "device-width" };',
      'export type Robots = MetadataRoute.Robots;',
      'export default async function Page({ ok }: { ok: boolean }) {',
      '  await headers();',
      '  const loc = await getRootLocale();',
      '  if (!loc) redirect("/login");',
      '  if (!ok) notFound();',
      '  return NextResponse.json({ ok: true });',
      '}',
      '',
    ].join('\n'),
    'src/components/nav.tsx': [
      "'use client';",
      'import dynamic from "next/dynamic";',
      'import Image from "next/image";',
      'import Link from "next/link";',
      'import { usePathname, useRouter } from "next/navigation";',
      "import { revalidatePath } from 'next/cache';",
      'export { dynamic, Image, Link, usePathname, useRouter, revalidatePath };',
      '',
    ].join('\n'),
    'src/app/[locale]/page.test.ts': [
      "import { vi } from 'vitest';",
      "vi.mock('next/navigation', () => ({ notFound: vi.fn(), redirect: vi.fn() }));",
      "vi.mock('next/root-params', () => ({ locale: vi.fn() }));",
      "const actual = await vi.importActual('next/server');",
      'export { actual };',
      '',
    ].join('\n'),
  });

  const dryRun = rewriteAppNextImports(appDir, { write: false });
  assert.deepEqual(dryRun.errors, []);
  assert.equal(dryRun.updates.length, 3);
  assert.equal(dryRun.wrote, false);
  // Dry-run does not modify disk.
  assert.match(
    fs.readFileSync(path.join(appDir, 'src/app/[locale]/page.tsx'), 'utf8'),
    /from 'next\/navigation'/
  );

  const written = rewriteAppNextImports(appDir, { write: true });
  assert.deepEqual(written.errors, []);
  assert.equal(written.wrote, true);

  const page = fs.readFileSync(
    path.join(appDir, 'src/app/[locale]/page.tsx'),
    'utf8'
  );
  assert.match(page, /from '@tuturuuu\/start-bridge\/next'/);
  assert.match(page, /from '@tuturuuu\/start-bridge\/next\/headers'/);
  assert.match(page, /from '@tuturuuu\/start-bridge\/next\/navigation'/);
  assert.match(page, /from '@tuturuuu\/start-bridge\/next\/root-params'/);
  assert.match(page, /from '@tuturuuu\/start-bridge\/next\/server'/);
  assert.doesNotMatch(page, /from ['"]next(?:\/|['"])/);

  const nav = fs.readFileSync(
    path.join(appDir, 'src/components/nav.tsx'),
    'utf8'
  );
  assert.match(nav, /from "@tuturuuu\/start-bridge\/next\/dynamic"/);
  assert.match(nav, /from "@tuturuuu\/start-bridge\/next\/image"/);
  assert.match(nav, /from "@tuturuuu\/start-bridge\/next\/link"/);
  assert.match(nav, /from "@tuturuuu\/start-bridge\/next\/navigation"/);
  assert.match(nav, /from '@tuturuuu\/start-bridge\/next\/cache'/);

  const pageTest = fs.readFileSync(
    path.join(appDir, 'src/app/[locale]/page.test.ts'),
    'utf8'
  );
  assert.match(
    pageTest,
    /vi\.mock\('@tuturuuu\/start-bridge\/next\/navigation'/
  );
  assert.match(
    pageTest,
    /vi\.mock\('@tuturuuu\/start-bridge\/next\/root-params'/
  );
  assert.match(
    pageTest,
    /vi\.importActual\('@tuturuuu\/start-bridge\/next\/server'\)/
  );

  // Idempotent on second run.
  const second = rewriteAppNextImports(appDir, { write: true });
  assert.deepEqual(second.errors, []);
  assert.equal(second.updates.length, 0);
});

test('rewrites next/og only when @cloudflare/pages-plugin-vercel-og is pinned', (t) => {
  const pinnedApp = createAppFixture(t, {
    'package.json': JSON.stringify({
      dependencies: { '@cloudflare/pages-plugin-vercel-og': '0.1.2' },
    }),
    'src/app/api/og/route.tsx': "import { ImageResponse } from 'next/og';\n",
  });
  const ok = rewriteAppNextImports(pinnedApp, { write: true });
  assert.deepEqual(ok.errors, []);
  assert.equal(
    fs.readFileSync(path.join(pinnedApp, 'src/app/api/og/route.tsx'), 'utf8'),
    `import { ImageResponse } from '${OG_REPLACEMENT}';\n`
  );

  const unpinnedApp = createAppFixture(t, {
    'package.json': JSON.stringify({ dependencies: {} }),
    'src/app/api/og/route.tsx': "import { ImageResponse } from 'next/og';\n",
  });
  const fail = rewriteAppNextImports(unpinnedApp, { write: true });
  assert.equal(fail.wrote, false);
  assert.equal(fail.errors.length, 1);
  assert.match(fail.errors[0], /@cloudflare\/pages-plugin-vercel-og@0\.1\.2/);
  assert.equal(
    fs.readFileSync(path.join(unpinnedApp, 'src/app/api/og/route.tsx'), 'utf8'),
    "import { ImageResponse } from 'next/og';\n"
  );
});

test('rewrites supported next/font imports and fails loudly on unsupported font names', () => {
  const ok = rewriteSource(
    "import { Inter, Geist_Mono } from 'next/font/google';\nimport localFont from 'next/font/local';\n",
    { file: 'src/app/layout.tsx' }
  );
  assert.deepEqual(ok.errors, []);
  assert.match(ok.output, /@tuturuuu\/start-bridge\/next\/font\/google/);
  assert.match(ok.output, /@tuturuuu\/start-bridge\/next\/font\/local/);

  const badFont = rewriteSource(
    "import { Unknown_Font } from 'next/font/google';\n",
    { file: 'src/app/layout.tsx' }
  );
  assert.equal(badFont.changed, false);
  assert.equal(badFont.errors.length, 1);
  assert.match(badFont.errors[0], /Unknown_Font/);
  assert.match(badFont.errors[0], /CSS font-family/);
});

test('fails loudly and writes nothing when any file has an unmapped next/dist or runtime bare next import', (t) => {
  const appDir = createAppFixture(t, {
    'package.json': JSON.stringify({ dependencies: {} }),
    'src/good.ts':
      "import { redirect } from 'next/navigation';\nexport { redirect };\n",
    'src/bad-deep.ts':
      "import { getPathMatch } from 'next/dist/shared/lib/router/utils/path-match';\nexport { getPathMatch };\n",
    'src/bad-experimental.ts':
      "import { getRewrittenUrl } from 'next/experimental/testing/server';\nexport { getRewrittenUrl };\n",
    'src/bad-runtime.ts': "import next from 'next';\nexport { next };\n",
  });

  const result = rewriteAppNextImports(appDir, { write: true });
  assert.equal(result.wrote, false);
  assert.equal(result.errors.length, 3);
  assert.match(
    result.errors.join('\n'),
    /next\/dist\/shared\/lib\/router\/utils\/path-match/
  );
  assert.match(result.errors.join('\n'), /next\/experimental\/testing\/server/);
  assert.match(result.errors.join('\n'), /bare 'next' runtime import/);
  // Atomic: even src/good.ts remains unmodified when another file fails.
  assert.equal(
    fs.readFileSync(path.join(appDir, 'src/good.ts'), 'utf8'),
    "import { redirect } from 'next/navigation';\nexport { redirect };\n"
  );
});

test('ignores comments and string literals mentioning next/* specifiers', () => {
  const source = [
    "// import { redirect } from 'next/navigation';",
    'const docs = "import { getPathMatch } from \'next/dist/shared/lib/router/utils/path-match\'";',
    'export { docs };',
    '',
  ].join('\n');
  const result = rewriteSource(source, { file: 'src/docs.ts' });
  assert.deepEqual(result.errors, []);
  assert.equal(result.changed, false);
  assert.equal(result.output, source);
});

test('refuses apps/web and packages/* unless explicitly overridden', (t) => {
  const repoDir = createAppFixture(t, {
    'apps/web/package.json': JSON.stringify({ name: '@tuturuuu/web' }),
    'apps/web/src/page.tsx': "import { redirect } from 'next/navigation';\n",
    'packages/ui/package.json': JSON.stringify({ name: '@tuturuuu/ui' }),
    'packages/ui/src/link.tsx': "import Link from 'next/link';\n",
  });

  assert.throws(
    () =>
      rewriteAppNextImports(path.join(repoDir, 'apps/web'), {
        write: true,
        repoRoot: repoDir,
      }),
    /Refusing to rewrite 'apps\/web'.*--allow-web-or-shared-package/
  );
  assert.throws(
    () =>
      rewriteAppNextImports(path.join(repoDir, 'packages/ui'), {
        write: true,
        repoRoot: repoDir,
      }),
    /Refusing to rewrite 'packages\/ui'.*--allow-web-or-shared-package/
  );
  // Both files remain untouched after refusal.
  assert.equal(
    fs.readFileSync(path.join(repoDir, 'apps/web/src/page.tsx'), 'utf8'),
    "import { redirect } from 'next/navigation';\n"
  );
  assert.equal(
    fs.readFileSync(path.join(repoDir, 'packages/ui/src/link.tsx'), 'utf8'),
    "import Link from 'next/link';\n"
  );

  // Explicit opt-in flag permits rewriting.
  const overridden = rewriteAppNextImports(path.join(repoDir, 'packages/ui'), {
    write: true,
    repoRoot: repoDir,
    allowWebOrSharedPackage: true,
  });
  assert.deepEqual(overridden.errors, []);
  assert.equal(overridden.wrote, true);
  assert.equal(
    fs.readFileSync(path.join(repoDir, 'packages/ui/src/link.tsx'), 'utf8'),
    "import Link from '@tuturuuu/start-bridge/next/link';\n"
  );
});
