const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { digest } = require('./security-route-reviewed-signed-in');
const { everyMethodIsGuarded } = require('./security-route-verified-guards');

const REPO_ROOT = path.resolve(__dirname, '../..');

test('security-route digest treats exact start-bridge next imports as equivalent to next/*', () => {
  const original = [
    "import { headers } from 'next/headers';",
    "import { notFound } from 'next/navigation';",
    "import { NextResponse } from 'next/server';",
    '',
    'export async function GET() {',
    '  await headers();',
    '  return NextResponse.json({ ok: true });',
    '}',
    '',
  ].join('\n');

  const rewritten = [
    "import { headers } from '@tuturuuu/start-bridge/next/headers';",
    "import { notFound } from '@tuturuuu/start-bridge/next/navigation';",
    "import { NextResponse } from '@tuturuuu/start-bridge/next/server';",
    '',
    'export async function GET() {',
    '  await headers();',
    '  return NextResponse.json({ ok: true });',
    '}',
    '',
  ].join('\n');

  const rewrittenRsc = rewritten.replace(
    '@tuturuuu/start-bridge/next/navigation',
    '@tuturuuu/start-bridge/rsc/navigation'
  );

  // Green half: pure import-specifier rewrites keep the exact baseline hash.
  assert.equal(digest(rewritten), digest(original));
  assert.equal(digest(Buffer.from(rewritten, 'utf8')), digest(original));
  assert.equal(digest(rewrittenRsc), digest(original));

  // Red half: a one-character body change changes the hash.
  const oneCharBodyChange = rewritten.replace('ok: true', 'ok: false');
  assert.notEqual(digest(oneCharBodyChange), digest(original));
  const oneCharWhitespaceChange = `${rewritten} `;
  assert.notEqual(digest(oneCharWhitespaceChange), digest(original));

  // Red half: an unrelated or unexported module specifier changes the hash.
  const unrelatedImport = rewritten.replace(
    '@tuturuuu/start-bridge/next/server',
    '@tuturuuu/other/next/server'
  );
  assert.notEqual(digest(unrelatedImport), digest(original));
  const unexportedBridgeSubpath = rewritten.replace(
    '@tuturuuu/start-bridge/next/server',
    '@tuturuuu/start-bridge/next/unexported'
  );
  assert.notEqual(digest(unexportedBridgeSubpath), digest(original));

  // Red half: string literals and nested template literals in the body are never normalized.
  const bodyStringOriginal = `${original}const label = 'next/server';\n`;
  const bodyStringBridge = `${original}const label = '@tuturuuu/start-bridge/next/server';\n`;
  assert.notEqual(digest(bodyStringBridge), digest(bodyStringOriginal));
  const nestedTplOriginal = `${original}const s = \`\${\`x\`}\nimport { NextResponse } from 'next/server';\n\`;\n`;
  const nestedTplBridge = `${original}const s = \`\${\`x\`}\nimport { NextResponse } from '@tuturuuu/start-bridge/next/server';\n\`;\n`;
  assert.notEqual(digest(nestedTplBridge), digest(nestedTplOriginal));

  // Green half: directive prologue without semicolon still normalizes following import.
  const directiveOriginal = `'use server'\n${original}`;
  const directiveRewritten = `'use server'\n${rewritten}`;
  assert.equal(digest(directiveRewritten), digest(directiveOriginal));
});

test('finance security-route-baseline files keep identical digests under both next/* and start-bridge imports', () => {
  const baseline = JSON.parse(
    fs.readFileSync(
      path.join(REPO_ROOT, 'scripts/ci/security-route-baseline.json'),
      'utf8'
    )
  );
  const subpaths =
    'headers|server|cache|navigation|link|image|dynamic|root-params';
  const nextImportRe = new RegExp(
    `(from\\s+['"])next\\/(${subpaths})(['"])`,
    'gu'
  );
  const bridgeImportRe = new RegExp(
    `(from\\s+['"])@tuturuuu\\/start-bridge\\/(?:next\\/(${subpaths})|rsc\\/(navigation))(['"])`,
    'gu'
  );
  const financeRoutes = baseline.filter(({ file }) => {
    if (!file.startsWith('apps/finance/')) return false;
    const source = fs.readFileSync(path.join(REPO_ROOT, file), 'utf8');
    return new RegExp(
      `from\\s+['"](?:@tuturuuu\\/start-bridge\\/(?:next|rsc)\\/|next\\/)(?:${subpaths})['"]`,
      'u'
    ).test(source);
  });
  assert.ok(financeRoutes.length > 0);
  for (const { file, digest: pinned } of financeRoutes) {
    const source = fs.readFileSync(path.join(REPO_ROOT, file), 'utf8');
    const nextVariant = source.replace(
      bridgeImportRe,
      (_match, prefix, nextSub, rscSub, quote) =>
        `${prefix}next/${nextSub ?? rscSub}${quote}`
    );
    const bridgeVariant = nextVariant.replace(
      nextImportRe,
      '$1@tuturuuu/start-bridge/next/$2$3'
    );
    assert.notEqual(bridgeVariant, nextVariant, file);
    assert.equal(digest(nextVariant), pinned, `${file} (next)`);
    assert.equal(digest(bridgeVariant), pinned, `${file} (bridge)`);
  }
});

test('refusal helper treats @tuturuuu/start-bridge/next/navigation and rsc/navigation as synchronous throws, rejecting unrelated modules', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'refusal-bridge-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const route = 'apps/web/src/app/api/example/route.ts';
  const guardFile = 'apps/web/src/lib/workspace-route-access.ts';
  fs.mkdirSync(path.dirname(path.join(root, guardFile)), { recursive: true });
  fs.writeFileSync(path.join(root, guardFile), 'export {};\n');

  const checkWithImport = (navModule) => {
    const source = [
      `import { notFound } from '${navModule}';`,
      "import { resolveWorkspaceRouteAccess } from '@/lib/workspace-route-access';",
      'export async function GET(req, { params }) {',
      '  const { wsId } = await params;',
      "  const access = await resolveWorkspaceRouteAccess(req, wsId, ['x']);",
      '  if (!access.ok) return notFound();',
      '  return Response.json({ ok: true });',
      '}',
      '',
    ].join('\n');
    fs.mkdirSync(path.dirname(path.join(root, route)), { recursive: true });
    fs.writeFileSync(path.join(root, route), source);
    return everyMethodIsGuarded(root, route, source);
  };

  assert.equal(checkWithImport('next/navigation'), true);
  assert.equal(checkWithImport('@tuturuuu/start-bridge/next/navigation'), true);
  assert.equal(checkWithImport('@tuturuuu/start-bridge/rsc/navigation'), true);
  assert.equal(checkWithImport('@tuturuuu/other/navigation'), false);
  assert.equal(checkWithImport('@/lib/fake-not-found'), false);
});
