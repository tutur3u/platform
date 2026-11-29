const assert = require('node:assert/strict');
const test = require('node:test');

test('root Vitest keeps Vitest projects and excludes native-runner Vite fallbacks', async () => {
  const { default: config } = await import('../vitest.config.ts');
  const projects = config.test.projects;
  // roadmap has its own Vitest config and still stays off this list.
  for (const app of [
    'api',
    'cms-renderer',
    'playground-execution',
    'roadmap',
    'status-api',
  ]) {
    assert.ok(!projects.includes(`apps/${app}`), app);
  }
  assert.ok(projects.includes('apps/abuse-guard'));
  assert.ok(projects.includes('apps/colab'));
  assert.ok(projects.includes('packages/*'));
  assert.ok(projects.includes('apps/web/e2e/fixtures/vitest.config.ts'));
});
