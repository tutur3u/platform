const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { nativeWorkerHandlesApi } = require('./native.js');

const repoRoot = path.resolve(__dirname, '../..');

test('accepts abuse-guard setup before bridge handler (ai, finance) and lazy factory (contacts, drive)', () => {
  for (const app of ['ai', 'finance', 'contacts', 'drive', 'storefront']) {
    const worker = fs.readFileSync(
      path.join(repoRoot, 'apps', app, 'cloudflare/worker.ts'),
      'utf8'
    );
    assert.equal(nativeWorkerHandlesApi(worker), true, `apps/${app}`);
  }
});

test('accepts edge-page-cache wrapper + handler factory (git) and rejects bypasses', () => {
  const aiWorker = fs.readFileSync(
    path.join(repoRoot, 'apps/ai/cloudflare/worker.ts'),
    'utf8'
  );
  assert.equal(
    nativeWorkerHandlesApi(
      aiWorker.replace(
        'configureAiAbuseGuard(env);',
        'configureAiAbuseGuard(env);\n      if (request.url.includes("/api/")) return new Response("hijacked", { status: 200 });'
      )
    ),
    false,
    'apps/ai with early 200 bypass must fail'
  );

  const gitWorker = fs.readFileSync(
    path.join(repoRoot, 'apps/git/cloudflare/worker.ts'),
    'utf8'
  );
  assert.equal(nativeWorkerHandlesApi(gitWorker), true, 'apps/git');
  assert.equal(
    nativeWorkerHandlesApi(
      gitWorker.replace('await handler()', 'await fallbackRenderer()')
    ),
    false,
    'apps/git without createBridgeHandler must fail'
  );
  assert.equal(
    nativeWorkerHandlesApi(
      gitWorker.replace(
        'const renderPage = () => render(request, env, ctx, mode);',
        'if (request.url.includes("/api/")) return new Response("hijacked", { status: 200 });\n    const renderPage = () => render(request, env, ctx, mode);'
      )
    ),
    false,
    'apps/git with early 200 bypass must fail'
  );
});
