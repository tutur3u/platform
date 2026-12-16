const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const repoRoot = path.resolve(__dirname, '..');

function read(filePath) {
  return fs.readFileSync(path.join(repoRoot, filePath), 'utf8');
}

test('internal-api package exists with exported client entrypoint', () => {
  const packageJson = JSON.parse(read('packages/internal-api/package.json'));

  assert.equal(packageJson.name, '@tuturuuu/internal-api');
  assert.deepEqual(packageJson.exports['./client'], {
    types: './dist/client.d.ts',
    import: './dist/client.js',
    require: './dist/client.js',
  });
});

test('migrated shared hooks no longer import the deprecated Supabase browser client', () => {
  const migratedFiles = [
    'apps/web/src/hooks/use-wallets.ts',
    'apps/web/src/hooks/use-transaction-categories.ts',
    'apps/calendar/src/components/settings/settings-dialog.tsx',
    'apps/finance/src/components/settings/settings-dialog.tsx',
    'apps/rewise/src/components/settings/settings-dialog.tsx',
    'apps/tasks/src/components/settings/settings-dialog.tsx',
    'packages/ui/src/hooks/use-user-config.ts',
    'packages/ui/src/hooks/use-workspace-members.ts',
    'packages/ui/src/hooks/use-workspace-user.ts',
    'packages/ui/src/hooks/use-workspace-permission.ts',
    'packages/ui/src/hooks/use-visible-workspaces.ts',
    'apps/web/src/lib/calendar-preferences-settings-bridge.tsx',
    'apps/contacts/src/app/[locale]/[wsId]/posts/filters.tsx',
    'apps/mail/src/app/[locale]/(dashboard)/[wsId]/mail-client.tsx',
    'apps/web/src/app/[locale]/(dashboard)/[wsId]/(dashboard)/permission-setup-banner.tsx',
    'apps/web/src/app/[locale]/(dashboard)/[wsId]/(dashboard)/components/mira-model-selector/use-mira-model-selector-data.ts',
    'apps/teach/src/app/[locale]/(dashboard)/[wsId]/education/quiz-sets/[setId]/linked-modules/linker.tsx',
    'apps/teach/src/app/[locale]/(dashboard)/[wsId]/education/quiz-sets/[setId]/linked-modules/row-actions.tsx',
    'apps/teach/src/app/[locale]/(dashboard)/[wsId]/education/courses/[courseId]/modules/[moduleId]/content/content-editor.tsx',
    'apps/teach/src/app/[locale]/(dashboard)/[wsId]/education/courses/[courseId]/modules/[moduleId]/quizzes/client-quizzes.tsx',
    'apps/teach/src/app/[locale]/(dashboard)/[wsId]/education/courses/[courseId]/modules/[moduleId]/flashcards/client-flashcards.tsx',
    'apps/web/src/app/[locale]/(dashboard)/[wsId]/documents/[documentId]/document-editor.tsx',
    'apps/drive/src/app/[locale]/(dashboard)/[wsId]/drive/drive-preview-media.tsx',
    'apps/drive/src/app/[locale]/(dashboard)/[wsId]/drive/use-drive-delete-mutation.ts',
    'apps/drive/src/app/[locale]/(dashboard)/[wsId]/drive/use-drive-queries.ts',
    'packages/ui/src/components/ui/custom/education/modules/module-toggle.tsx',
    'packages/ui/src/components/ui/custom/education/modules/resources/delete-resource.tsx',
    'packages/ui/src/components/ui/custom/education/modules/resources/file-display.tsx',
    'packages/ui/src/components/ui/custom/education/modules/youtube/delete-link-button.tsx',
    'packages/ui/src/components/ui/finance/transactions/transactionId/bill.tsx',
    'packages/ui/src/components/ui/finance/transactions/transactionId/row-actions.tsx',
    'packages/ui/src/components/ui/finance/transactions/category-filter.tsx',
    'packages/ui/src/components/ui/finance/transactions/user-filter.tsx',
    'packages/ui/src/components/ui/finance/transactions/period-charts/category-donut-chart.tsx',
    'packages/ui/src/components/ui/finance/transactions/period-charts/category-breakdown-dialog.tsx',
    'packages/ui/src/components/ui/finance/transactions/period-charts/period-breakdown-panel.tsx',
    'packages/ui/src/components/ui/finance/analytics/spending-trends-chart.tsx',
    'packages/ui/src/components/ui/finance/analytics/category-spending-chart.tsx',
    'packages/ui/src/components/ui/finance/recurring/form.tsx',
    'packages/ui/src/components/ui/finance/recurring/recurring-transactions-page.tsx',
    'packages/tasks-ui/src/calendar/components/quick-task-dialog.tsx',
    'packages/tasks-ui/src/calendar/components/task-form.tsx',
    'packages/tasks-ui/src/calendar/components/task-list-form.tsx',
    'packages/ui/src/components/ui/finance/wallets/walletId/wallet-role-access.tsx',
    'packages/ui/src/components/ui/legacy/calendar/settings/hour-settings.tsx',
    'packages/tasks-ui/src/tu-do/boards/boardId/task-form.tsx',
    'packages/tasks-ui/src/tu-do/boards/workspace-projects-client-page.tsx',
    'packages/tasks-ui/src/tu-do/drafts/draft-convert-dialog.tsx',
    'packages/tasks-ui/src/tu-do/my-tasks/task-list-with-completion.tsx',
    'packages/tasks-ui/src/tu-do/my-tasks/use-my-tasks-state.ts',
    'packages/tasks-ui/src/tu-do/my-tasks/use-task-context-actions.ts',
    'apps/track/src/app/[locale]/(dashboard)/[wsId]/components/workspace-select-dialog.tsx',
    'apps/track/src/app/[locale]/(dashboard)/[wsId]/components/use-workspace-tasks.ts',
    'apps/track/src/app/[locale]/(dashboard)/[wsId]/components/time-tracker-content.tsx',
    'apps/web/src/app/[locale]/(marketing)/contact/contact-form.tsx',
    'apps/web/src/app/[locale]/(dashboard)/[wsId]/(workspace-settings)/inquiries/inquiry-detail-modal.tsx',
    'packages/tasks-ui/src/calendar/components/priority-view.tsx',
    'apps/web/src/app/[locale]/(dashboard)/[wsId]/ai-chat/chat.tsx',
    'apps/rewise/src/app/[locale]/(dashboard)/[wsId]/structure.tsx',
  ];

  for (const file of migratedFiles) {
    const source = read(file);
    assert.doesNotMatch(
      source,
      /@tuturuuu\/supabase\/next\/client/,
      `Expected ${file} to stop importing @tuturuuu/supabase/next/client`
    );
    assert.match(
      source,
      /@tuturuuu\/(internal-api(?:\/|')|utils\/task-helper'|ui\/hooks\/use-visible-workspaces')/,
      `Expected ${file} to import the shared internal API package or helper wrapper`
    );
  }
});

const NATIVE_API_FALLBACK_CANDIDATES = [
  'cloudflare/worker.ts',
  'src/runtime/handler.ts',
  'src/native/shortener-request.ts',
  'src/app/api/[...path]/route.ts',
];

function hasNativeCentralApiFallback(rootDir, appName) {
  for (const relativeFile of NATIVE_API_FALLBACK_CANDIDATES) {
    const filePath = path.join(rootDir, 'apps', appName, relativeFile);
    if (!fs.existsSync(filePath)) continue;
    const source = fs.readFileSync(filePath, 'utf8');
    const bridgeFallback =
      /createBridgeHandler/.test(source) && /centralApiOrigin/.test(source);
    const customFallback =
      /forwardToCentralApi|forwardToOwner|forwardApi\(|INTERNAL_WEB_API_ORIGIN/.test(
        source
      );
    if (bridgeFallback || customFallback) return true;
  }
  return false;
}

function verifySatelliteApiFallback(rootDir, appName) {
  const nextConfigPath = path.join(rootDir, 'apps', appName, 'next.config.ts');
  if (fs.existsSync(nextConfigPath)) {
    const source = fs.readFileSync(nextConfigPath, 'utf8');
    assert.match(source, /createTuturuuuNextConfig/, `apps/${appName}`);
    assert.match(source, /resolveTuturuuuWebAppUrl/, `apps/${appName}`);
    const varMatch = source.match(
      /const\s+([A-Za-z_$][\w$]*)\s*=\s*resolveTuturuuuWebAppUrl\(/
    );
    const destinationPattern = varMatch
      ? new RegExp(
          `destination:\\s*\`\\$\\{${varMatch[1]}\\}\\/api\\/:path\\*\``
        )
      : /destination:\s*`\$\{resolveTuturuuuWebAppUrl\([^)]*\)\}\/api\/:path\*`/;
    assert.match(source, /fallback:\s*\[/, `apps/${appName}`);
    assert.match(source, destinationPattern, `apps/${appName}`);
    return;
  }

  assert.ok(
    hasNativeCentralApiFallback(rootDir, appName),
    `apps/${appName} has no next.config.ts and no native central API fallback wiring`
  );
}

test('non-web apps fall back unmatched API routes to the central web app', () => {
  const appsDir = path.join(repoRoot, 'apps');
  const discoveredApps = new Set([
    'calendar',
    'external',
    'drive',
    'finance',
    'meet',
    'nova',
    'playground',
    'rewise',
    'shortener',
    'tasks',
    'track',
  ]);

  for (const entry of fs.readdirSync(appsDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === 'web') continue;
    const nextConfigPath = path.join(appsDir, entry.name, 'next.config.ts');
    if (
      fs.existsSync(nextConfigPath) &&
      /\/api\/:path\*/.test(fs.readFileSync(nextConfigPath, 'utf8'))
    ) {
      discoveredApps.add(entry.name);
    }
  }

  for (const appName of [...discoveredApps].sort()) {
    verifySatelliteApiFallback(repoRoot, appName);
  }
});

test('satellite API fallback check tolerates deleted next.config.ts when native fallback is wired', (t) => {
  const fixtureRoot = fs.mkdtempSync(
    path.join(os.tmpdir(), 'internal-api-fallback-')
  );
  t.after(() => fs.rmSync(fixtureRoot, { recursive: true, force: true }));

  const writeFixture = (relativePath, content) => {
    const fullPath = path.join(fixtureRoot, relativePath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, content, 'utf8');
  };

  writeFixture(
    'apps/finance/cloudflare/worker.ts',
    [
      "import { createBridgeHandler } from '@tuturuuu/start-bridge/start/handler';",
      'export const handler = createBridgeHandler({',
      "  centralApiOrigin: (env) => env.INTERNAL_WEB_API_ORIGIN ?? 'https://tuturuuu.com',",
      '});',
    ].join('\n')
  );
  assert.doesNotThrow(() => verifySatelliteApiFallback(fixtureRoot, 'finance'));

  writeFixture(
    'apps/broken/cloudflare/worker.ts',
    'export default { fetch: () => new Response("ok") };\n'
  );
  assert.throws(
    () => verifySatelliteApiFallback(fixtureRoot, 'broken'),
    /no native central API fallback wiring/
  );
});

test('shared satellite logout asks for confirmation before clearing sessions', () => {
  const source = read('packages/satellite/src/components/user-nav-client.tsx');

  assert.match(source, /createLogoutConfirmationUrl\(\{/);
  assert.match(source, /appOrigin: window\.location\.origin/);
  assert.doesNotMatch(source, /fetch\('\/api\/auth\/logout'/);
  assert.match(source, /router\.push\(/);
  assert.doesNotMatch(source, /@tuturuuu\/supabase\/next\/auth-browser/);
  assert.doesNotMatch(source, /@tuturuuu\/supabase\/next\/client/);
});

test('CLI auth uses Tuturuuu-managed JWTs instead of Supabase Auth sessions', () => {
  const verifyRoute = read(
    'apps/web/src/legacy-api-routes/cli/auth/verify/route.ts'
  );
  const refreshRoute = read('apps/web/src/app/api/cli/auth/refresh/route.ts');
  const crossAppServer = read('packages/auth/src/cross-app/server.ts');

  assert.match(verifyRoute, /sessionKind:\s*'cli-app-session'/);
  assert.doesNotMatch(verifyRoute, /sessionKind:\s*'supabase'/);
  assert.match(refreshRoute, /verifyCliRefreshToken/);
  assert.match(refreshRoute, /createCliAppSession/);
  assert.doesNotMatch(
    refreshRoute,
    /createDetachedClient|auth\.refreshSession/
  );
  assert.doesNotMatch(crossAppServer, /generateLink|verifyOtp/);
});
