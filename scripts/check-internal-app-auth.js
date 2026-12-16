#!/usr/bin/env node

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const REGISTERED_APPS = [
  'ai',
  'calendar',
  'chat',
  'cms',
  'contacts',
  'docs-app',
  'drive',
  'finance',
  'forms',
  'lettin',
  'git',
  'hive',
  'inventory',
  'storefront',
  'learn',
  'mail',
  'meet',
  'parley',
  'mind',
  'nova',
  'pay',
  'rewise',
  'tasks',
  'teach',
  'track',
  'whiteboards',
  'wiki',
  'slides',
  'sheets',
];
const REGISTERED_APP_TARGETS = {
  ai: 'ai',
  calendar: 'calendar',
  chat: 'chat',
  cms: 'cms',
  contacts: 'contacts',
  'docs-app': 'docs-app',
  drive: 'drive',
  finance: 'finance',
  forms: 'forms',
  lettin: 'lettin',
  git: 'git',
  hive: 'hive',
  inventory: 'inventory',
  storefront: 'storefront',
  learn: 'learn',
  mail: 'mail',
  meet: 'meet',
  parley: 'parley',
  mind: 'mind',
  nova: 'nova',
  pay: 'pay',
  rewise: 'rewise',
  tasks: 'tasks',
  teach: 'teach',
  track: 'track',
  whiteboards: 'whiteboards',
  wiki: 'wiki',
  slides: 'slides',
  sheets: 'sheets',
};
// Native apps served only under tuturuuu.com/<app>. They resolve the actor
// with getSatelliteAppSessionUser from the shared-origin central session, so
// they mint no cross-app token and expose no local verifier, but every actor
// rule below applies to their source.
const SHARED_ORIGIN_SESSION_APPS = ['research'];
const COMPATIBLE_SESSION_FALLBACK_FILES = new Set([
  'apps/calendar/src/lib/api-auth.ts',
  'apps/hive/src/lib/api-auth.ts',
  'apps/inventory/src/lib/api-auth.ts',
  'apps/learn/src/lib/api-auth.ts',
  'apps/mail/src/lib/mail/auth.ts',
  'apps/mind/src/lib/api-auth.ts',
  'apps/teach/src/lib/api-auth.ts',
  'packages/satellite/src/workspace-access.ts',
]);
const CHECKED_SUPABASE_AUTH_FALLBACK_FILES = new Set([
  'apps/hive/src/app/api/v1/hive/_shared.ts',
]);
// The shared `@tuturuuu/ui/custom/workspace-wrapper` calls `getWorkspace(wsId)`
// with no `user`, which falls back to a cookie-backed Supabase client. That is
// correct in apps/web, but a satellite authenticates with a Tuturuuu app-session
// JWT, so the fallback resolves an ANONYMOUS client: the workspace lookup returns
// null, the page 404s ("Workspace not found: personal"), and the in-flight
// Supabase fetches outlive the aborted render as HANGING_PROMISE_REJECTION. This
// took down the whole apps/contacts users surface in production.
//
// A registered app must use an app-local wrapper that threads the app-session
// user through `getWorkspace(id, { useAdmin: true, user })` — see
// `apps/contacts/src/{lib/workspace.ts,components/workspace-wrapper.tsx}` and the
// equivalent `src/lib/workspace.ts` in apps/finance, apps/drive, and apps/calendar.
//
// apps/pay is a KNOWN outstanding instance of this bug, allowlisted only so the
// rule can be enforced for every other app. Its billing pages need the same
// app-local wrapper treatment.
const SHARED_WORKSPACE_WRAPPER_ALLOWED_FILES = new Set();
const FORBIDDEN_PATTERNS = [
  {
    allowedFiles: COMPATIBLE_SESSION_FALLBACK_FILES,
    pattern: /@tuturuuu\/supabase\/next\/auth-session-user/u,
    message: 'Use @tuturuuu/auth/app-session instead of Supabase session auth.',
  },
  {
    allowedFiles: SHARED_WORKSPACE_WRAPPER_ALLOWED_FILES,
    pattern: /@tuturuuu\/ui\/custom\/workspace-wrapper/u,
    message:
      'Registered app code must not use the shared WorkspaceWrapper — it resolves the workspace from an anonymous Supabase client on a satellite domain. Use an app-local wrapper that passes the app-session user into getWorkspace.',
  },
  {
    pattern: /@tuturuuu\/utils\/user-helper/u,
    message:
      'Registered app code must resolve actors from Tuturuuu app-session auth, not Supabase-backed user helpers.',
  },
  {
    pattern: /@tuturuuu\/supabase\/next\/auth-browser/u,
    message: 'Satellite logout must clear the Tuturuuu app-session cookie.',
  },
  {
    allowedFiles: CHECKED_SUPABASE_AUTH_FALLBACK_FILES,
    pattern:
      /supabase\.auth\.(getUser|setSession|signOut|exchangeCodeForSession|signInWithOtp|signUp|verifyOtp|updateUser)/u,
    message:
      'Registered app auth surfaces must not call supabase.auth.* directly.',
  },
];

function walkFiles(targetPath) {
  const absolutePath = path.join(ROOT, targetPath);

  if (!fs.existsSync(absolutePath)) {
    return [];
  }

  const stat = fs.statSync(absolutePath);

  if (stat.isFile()) {
    return [targetPath];
  }

  return fs.readdirSync(absolutePath).flatMap((entry) => {
    const childPath = path.join(targetPath, entry);
    const childStat = fs.statSync(path.join(ROOT, childPath));

    if (childStat.isDirectory()) {
      return walkFiles(childPath);
    }

    return /\.(ts|tsx)$/u.test(entry) ? [childPath] : [];
  });
}

const files = [
  ...[...REGISTERED_APPS, ...SHARED_ORIGIN_SESSION_APPS].flatMap((app) =>
    walkFiles(`apps/${app}/src`)
  ),
  ...walkFiles('packages/satellite/src'),
].filter((filePath, index, all) => all.indexOf(filePath) === index);

const failures = [];

// `getWorkspace(id)` / `getPermissions({ wsId })` called WITHOUT an actor fall
// back to a cookie-backed Supabase client, which is anonymous on a satellite
// domain (see SHARED_WORKSPACE_WRAPPER_ALLOWED_FILES above for the full failure
// mode). A registered app must always pass the app-session `user` (or a
// `request` for route handlers), normally via its `src/lib/workspace.ts`.
//
// Registered satellites must keep the verified app-session actor through every
// workspace lookup. Do not allow new per-app debt: all registered apps are
// checked together after the actor-aware migration.
const ACTORLESS_CHECK_APPS = new Set([
  ...REGISTERED_APPS,
  ...SHARED_ORIGIN_SESSION_APPS,
]);
const ACTORLESS_WORKSPACE_CALL = /\bgetWorkspace\(\s*[\w.]+\s*\)/gu;
const ACTORLESS_PERMISSIONS_CALL = /\bgetPermissions\(\s*\{([\s\S]*?)\}\s*\)/gu;
const ACTORLESS_NORMALIZE_CALL = /\bnormalizeWorkspaceId\(\s*[^,()]+\s*\)/gu;

// Comments routinely quote the very call shapes this rule forbids (including in
// the helpers written to fix them), so strip them before matching.
function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//gu, '')
    .replace(/(^|[^:])\/\/.*$/gmu, '$1');
}

function findActorlessWorkspaceCalls(filePath, rawSource) {
  const problems = [];

  if (
    /\.(test|spec)\.(ts|tsx)$/u.test(filePath) ||
    filePath.includes('/__tests__/')
  ) {
    return problems;
  }

  const app = filePath.split('/')[1];
  if (!ACTORLESS_CHECK_APPS.has(app)) {
    return problems;
  }

  const source = stripComments(rawSource);

  if (!/@tuturuuu\/utils\/workspace-helper/u.test(source)) {
    return problems;
  }

  // getWorkspace(id) — a single argument means no { user } / { useAdmin } opts.
  if (ACTORLESS_WORKSPACE_CALL.test(source)) {
    problems.push(
      'getWorkspace() called without an actor. Pass the app-session user: getWorkspace(id, { useAdmin: true, user }).'
    );
  }
  ACTORLESS_WORKSPACE_CALL.lastIndex = 0;

  for (const match of source.matchAll(ACTORLESS_PERMISSIONS_CALL)) {
    const args = match[1] ?? '';
    if (!/\buser\b/u.test(args)) {
      problems.push(
        'getPermissions() called without an explicit actor. A request-only client is anonymous for satellite app sessions; pass getPermissions({ user, wsId }).'
      );
      break;
    }
  }

  if (ACTORLESS_NORMALIZE_CALL.test(source)) {
    problems.push(
      'normalizeWorkspaceId() called without actor-bearing context. Resolve the satellite actor first or pass the authenticated client from the app auth wrapper.'
    );
  }
  ACTORLESS_NORMALIZE_CALL.lastIndex = 0;

  return problems;
}

function findMissingSessionRequestBoundary(filePath, rawSource) {
  if (
    !filePath.endsWith('/layout.tsx') ||
    /\.(test|spec)\.tsx$/u.test(filePath)
  ) {
    return [];
  }

  const source = stripComments(rawSource);
  const sessionCallIndex = source.indexOf('getSatelliteAppSessionUser(');
  if (sessionCallIndex === -1) {
    return [];
  }

  const connectionCallIndex = source.indexOf('await connection()');
  if (connectionCallIndex === -1 || connectionCallIndex > sessionCallIndex) {
    return [
      'Workspace layouts must call await connection() before satellite session resolution so Cache Components never prerenders request-specific auth state.',
    ];
  }

  if (
    !/import\s*\{[^}]*\bconnection\b[^}]*\}\s*from\s*['"](?:@tuturuuu\/start-bridge\/)?next\/server['"]/su.test(
      source
    )
  ) {
    return [
      'Workspace layouts that call await connection() must import connection from next/server or @tuturuuu/start-bridge/next/server.',
    ];
  }

  return [];
}

for (const filePath of files) {
  const source = fs.readFileSync(path.join(ROOT, filePath), 'utf8');
  // Match against comment-free source for the same reason the actorless rule
  // does: the helpers written to FIX these violations document the forbidden
  // call shape they replaced, and quoting it must not re-trip the guard.
  const executableSource = stripComments(source);

  const isTestFile =
    /\.(test|spec)\.(ts|tsx)$/u.test(filePath) ||
    filePath.includes('/__tests__/');
  for (const { allowedFiles, pattern, message } of FORBIDDEN_PATTERNS) {
    if (
      !isTestFile &&
      pattern.test(executableSource) &&
      !allowedFiles?.has(filePath)
    ) {
      failures.push(`${filePath}: ${message}`);
    }
  }

  for (const problem of findActorlessWorkspaceCalls(filePath, source)) {
    failures.push(`${filePath}: ${problem}`);
  }

  for (const problem of findMissingSessionRequestBoundary(filePath, source)) {
    failures.push(`${filePath}: ${problem}`);
  }
}

const verifierSource = fs.readFileSync(
  path.join(ROOT, 'packages/auth/src/cross-app/index.ts'),
  'utf8'
);
const crossAppServerSource = fs.readFileSync(
  path.join(ROOT, 'packages/auth/src/cross-app/server.ts'),
  'utf8'
);
const cliVerifySource = fs.readFileSync(
  path.join(ROOT, 'apps/web/src/legacy-api-routes/cli/auth/verify/route.ts'),
  'utf8'
);
const cliRefreshSource = fs.readFileSync(
  path.join(ROOT, 'apps/web/src/app/api/cli/auth/refresh/route.ts'),
  'utf8'
);
const hiveSharedPath = 'apps/hive/src/app/api/v1/hive/_shared.ts';
const hiveSharedSource = fs.readFileSync(
  path.join(ROOT, hiveSharedPath),
  'utf8'
);
const internalApiClientSource = fs.readFileSync(
  path.join(ROOT, 'packages/internal-api/src/client.ts'),
  'utf8'
);
const appSessionSource = fs.readFileSync(
  path.join(ROOT, 'packages/auth/src/app-session.ts'),
  'utf8'
);
const authIndexSource = fs.readFileSync(
  path.join(ROOT, 'packages/auth/src/index.ts'),
  'utf8'
);
const supabaseServerSource = fs.readFileSync(
  path.join(ROOT, 'packages/supabase/src/next/server.ts'),
  'utf8'
);
const webApiAuthSource = fs.readFileSync(
  path.join(ROOT, 'apps/web/src/lib/api-auth.ts'),
  'utf8'
);

if (/supabase\.auth\.setSession/u.test(verifierSource)) {
  failures.push(
    'packages/auth/src/cross-app/index.ts: Shared verifier must trust the HttpOnly app-session cookie instead of setting Supabase sessions.'
  );
}

if (/sessionKind:\s*['"]supabase['"]/u.test(cliVerifySource)) {
  failures.push(
    'apps/web/src/legacy-api-routes/cli/auth/verify/route.ts: CLI login must return Tuturuuu-managed app-session JWTs, not Supabase Auth sessions.'
  );
}

if (/createDetachedClient|auth\.refreshSession/u.test(cliRefreshSource)) {
  failures.push(
    'apps/web/src/app/api/cli/auth/refresh/route.ts: CLI refresh must rotate Tuturuuu-managed JWTs instead of calling Supabase Auth refresh.'
  );
}

if (/generateLink|verifyOtp|createDetachedClient/u.test(crossAppServerSource)) {
  failures.push(
    'packages/auth/src/cross-app/server.ts: Cross-app verification must not mint Supabase sessions with magic links or OTP verification.'
  );
}

const hiveAppSessionIndex = hiveSharedSource.indexOf('verifyAppSessionToken');
const hiveSupabaseUserIndex = hiveSharedSource.indexOf('supabase.auth.getUser');

if (
  hiveAppSessionIndex === -1 ||
  !/targetApp:\s*['"]hive['"]/u.test(hiveSharedSource)
) {
  failures.push(
    `${hiveSharedPath}: Hive gateway APIs must resolve Tuturuuu app-session JWTs for target app hive.`
  );
}

if (
  hiveSupabaseUserIndex !== -1 &&
  (hiveAppSessionIndex === -1 || hiveSupabaseUserIndex < hiveAppSessionIndex)
) {
  failures.push(
    `${hiveSharedPath}: Hive gateway APIs must check Tuturuuu app-session auth before Supabase Auth fallback.`
  );
}

if (
  !/createAdminClient\(\{\s*noCookie:\s*true\s*\}\)/u.test(hiveSharedSource)
) {
  failures.push(
    `${hiveSharedPath}: Hive admin checks must use noCookie admin clients for app-session requests.`
  );
}

if (
  !/tuturuuu_app_session/u.test(internalApiClientSource) ||
  !/sanitizeForwardedCookieHeader/u.test(internalApiClientSource) ||
  !/SUPABASE_AUTH_COOKIE_PATTERN/u.test(internalApiClientSource)
) {
  failures.push(
    'packages/internal-api/src/client.ts: Forwarded app-session internal API auth must strip Supabase auth cookies.'
  );
}

if (
  !/SUPABASE_AUTH_COOKIE_PATTERN/u.test(appSessionSource) ||
  !/clearSupabaseAuthCookies/u.test(appSessionSource)
) {
  failures.push(
    'packages/auth/src/app-session.ts: Registered apps must share app-session Supabase auth cookie cleanup.'
  );
}

if (
  /@tuturuuu\/supabase\/next\/server/u.test(appSessionSource) ||
  /getSupabaseSessionUser/u.test(appSessionSource)
) {
  failures.push(
    'packages/auth/src/app-session.ts: Public app-session exports must not import Supabase server helpers that depend on next/headers.'
  );
}

if (/\bsupabase-session-user\b/u.test(authIndexSource)) {
  failures.push(
    'packages/auth/src/index.ts: Server-only Supabase session helpers must not be exported from the @tuturuuu/auth root entry.'
  );
}

const registeredProxyPaths = [
  'apps/ai/src/proxy.ts',
  'apps/calendar/src/proxy.ts',
  'apps/chat/src/proxy.ts',
  'apps/cms/src/proxy.ts',
  'apps/contacts/src/proxy.ts',
  'apps/drive/src/proxy.ts',
  'apps/finance/src/proxy.ts',
  'apps/forms/src/proxy.ts',
  'apps/lettin/src/proxy.ts',
  'apps/git/src/proxy.ts',
  'apps/hive/src/proxy.ts',
  'apps/inventory/src/proxy.ts',
  'apps/storefront/src/proxy.ts',
  'apps/learn/src/proxy.ts',
  'apps/mail/src/proxy.ts',
  'apps/meet/src/proxy.ts',
  'apps/mind/src/proxy.ts',
  'apps/nova/src/proxy.ts',
  'apps/pay/src/proxy.ts',
  'apps/rewise/src/proxy.ts',
  'apps/tasks/src/proxy.ts',
  'apps/teach/src/proxy.ts',
  'apps/track/src/proxy.ts',
  'apps/whiteboards/src/proxy.ts',
  'apps/wiki/src/proxy.ts',
  'apps/docs-app/src/proxy.ts',
  'apps/slides/src/proxy.ts',
  'apps/sheets/src/proxy.ts',
];

for (const proxyPath of registeredProxyPaths) {
  const proxySource = fs.readFileSync(path.join(ROOT, proxyPath), 'utf8');
  if (!/clearSupabaseAuthCookies/u.test(proxySource)) {
    failures.push(
      `${proxyPath}: Registered app proxies must expire stale Supabase auth cookies when using app-session auth.`
    );
  }
}

const registeredAppConstantPaths = [
  ['apps/ai/src/constants/common.ts', REGISTERED_APP_TARGETS.ai],
  ['apps/calendar/src/constants/common.ts', REGISTERED_APP_TARGETS.calendar],
  ['apps/chat/src/constants/common.ts', REGISTERED_APP_TARGETS.chat],
  ['apps/cms/src/constants/common.ts', REGISTERED_APP_TARGETS.cms],
  ['apps/contacts/src/constants/common.ts', REGISTERED_APP_TARGETS.contacts],
  ['apps/drive/src/constants/common.ts', REGISTERED_APP_TARGETS.drive],
  ['apps/wiki/src/constants/common.ts', REGISTERED_APP_TARGETS.wiki],
  ['apps/docs-app/src/constants/common.ts', REGISTERED_APP_TARGETS['docs-app']],
  ['apps/slides/src/constants/common.ts', REGISTERED_APP_TARGETS.slides],
  ['apps/sheets/src/constants/common.ts', REGISTERED_APP_TARGETS.sheets],
  ['apps/finance/src/constants/common.ts', REGISTERED_APP_TARGETS.finance],
  ['apps/forms/src/constants/common.ts', REGISTERED_APP_TARGETS.forms],
  ['apps/lettin/src/constants/common.ts', REGISTERED_APP_TARGETS.lettin],
  ['apps/git/src/constants/common.ts', REGISTERED_APP_TARGETS.git],
  ['apps/hive/src/constants/app-origins.ts', REGISTERED_APP_TARGETS.hive],
  ['apps/inventory/src/constants/common.ts', REGISTERED_APP_TARGETS.inventory],
  [
    'apps/storefront/src/constants/common.ts',
    REGISTERED_APP_TARGETS.storefront,
  ],
  ['apps/learn/src/constants/common.ts', REGISTERED_APP_TARGETS.learn],
  ['apps/mail/src/constants/common.ts', REGISTERED_APP_TARGETS.mail],
  ['apps/meet/src/constants/common.ts', REGISTERED_APP_TARGETS.meet],
  // Mind resolves its URLs in a module free of satellite imports (i18n cycle).
  ['apps/mind/src/constants/app-urls.ts', REGISTERED_APP_TARGETS.mind],
  ['apps/nova/src/constants/common.ts', REGISTERED_APP_TARGETS.nova],
  ['apps/pay/src/constants/common.ts', REGISTERED_APP_TARGETS.pay],
  ['apps/rewise/src/constants/common.ts', REGISTERED_APP_TARGETS.rewise],
  ['apps/tasks/src/constants/common.ts', REGISTERED_APP_TARGETS.tasks],
  ['apps/teach/src/constants/common.ts', REGISTERED_APP_TARGETS.teach],
  ['apps/track/src/constants/common.ts', REGISTERED_APP_TARGETS.track],
  [
    'apps/whiteboards/src/constants/common.ts',
    REGISTERED_APP_TARGETS.whiteboards,
  ],
];

for (const [constantPath, appName] of registeredAppConstantPaths) {
  const constantsSource = fs.readFileSync(
    path.join(ROOT, constantPath),
    'utf8'
  );

  if (!/resolveInternalAppUrl/u.test(constantsSource)) {
    failures.push(
      `${constantPath}: Registered app URL constants must reject generic env URLs that point at another internal app.`
    );
  }

  if (
    !new RegExp(`appName:\\s*['"]${appName}['"]`, 'u').test(constantsSource)
  ) {
    failures.push(
      `${constantPath}: Registered app URL constants must resolve the app host for target ${appName}.`
    );
  }

  if (
    /process\.env\.(?:BASE_URL|TTR_URL|API_URL)\s*\|\|\s*(?:process\.env\.NODE_ENV\s*===\s*['"]production['"]|PROD_MODE)/u.test(
      constantsSource
    )
  ) {
    failures.push(
      `${constantPath}: Registered app URL constants must not rely on ||/?: auth-origin precedence.`
    );
  }
}

// The registered origins live in `internal-domain-entries.ts`; the resolver in
// `internal-domains.ts` re-exports them.
const internalDomainsSource = [
  'packages/utils/src/internal-domains.ts',
  'packages/utils/src/internal-domain-entries.ts',
]
  .map((file) => fs.readFileSync(path.join(ROOT, file), 'utf8'))
  .join('\n');

if (
  !/name:\s*['"]calendar['"],\s*url:\s*['"]http:\/\/localhost:7806['"]/su.test(
    internalDomainsSource
  )
) {
  failures.push(
    'packages/utils/src/internal-domain-entries.ts: Calendar dev auth return URLs must use the app dev port 7806.'
  );
}

if (
  !/requestHasAppSessionAuth/u.test(supabaseServerSource) ||
  !/createNoCookieAnonProxyClient/u.test(supabaseServerSource)
) {
  failures.push(
    'packages/supabase/src/next/server.ts: App-session requests must not fall back to Supabase cookie-backed clients.'
  );
}

for (const app of REGISTERED_APPS) {
  const targetApp = REGISTERED_APP_TARGETS[app];
  const verifierPath = `apps/${app}/src/app/api/auth/verify-app-token/route.ts`;
  const verifierAbsolutePath = path.join(ROOT, verifierPath);

  if (!fs.existsSync(verifierAbsolutePath)) {
    failures.push(
      `${verifierPath}: Registered apps must expose a local cross-app token verifier.`
    );
    continue;
  }

  const verifierRouteSource = fs.readFileSync(verifierAbsolutePath, 'utf8');

  if (
    !new RegExp(`createPOST\\(['"]${targetApp}['"]`, 'u').test(
      verifierRouteSource
    )
  ) {
    failures.push(
      `${verifierPath}: Cross-app verifier must mint app-session cookies for target app ${targetApp}.`
    );
  }

  if (
    !/verificationBaseUrl:\s*(?:WEB_APP_URL|TTR_URL)/u.test(verifierRouteSource)
  ) {
    failures.push(
      `${verifierPath}: Cross-app verifier must delegate token validation to the central Web verifier so the Web-issued app-session cookie is set.`
    );
  }
}

const tasksSourceFiles = walkFiles('apps/tasks/src');
for (const filePath of tasksSourceFiles) {
  const source = fs.readFileSync(path.join(ROOT, filePath), 'utf8');

  if (/targetApp:\s*['"]tudo['"]/u.test(source)) {
    failures.push(
      `${filePath}: Tasks app-session target must use the registered app name "tasks", not the legacy app name "tudo".`
    );
  }
}

const withSessionAuthStart = webApiAuthSource.indexOf(
  'export function withSessionAuth'
);
const withSessionAuthSource =
  withSessionAuthStart === -1
    ? ''
    : webApiAuthSource.slice(withSessionAuthStart);
const appSessionAuthIndex = withSessionAuthSource.indexOf(
  'allowAppSessionAuth'
);
// The fallback may pass a Supabase-only view of the request. App-session
// resolution still has to appear earlier in withSessionAuth.
const fallbackSupabaseIndex = withSessionAuthSource.indexOf(
  'const supabase = (await createClient('
);

if (
  appSessionAuthIndex === -1 ||
  fallbackSupabaseIndex === -1 ||
  fallbackSupabaseIndex < appSessionAuthIndex
) {
  failures.push(
    'apps/web/src/lib/api-auth.ts: withSessionAuth must resolve app-session JWTs before creating Supabase request clients.'
  );
}

const appSessionAwareWebRoutes = [
  'apps/web/src/legacy-api-routes/v1/ai/chats/route.ts',
  'apps/web/src/legacy-api-routes/v1/ai/chats/[chatId]/route.ts',
  'apps/web/src/legacy-api-routes/v1/cms/workspaces/route.ts',
  'apps/web/src/legacy-api-routes/v1/nova/me/team/route.ts',
];

for (const routePath of appSessionAwareWebRoutes) {
  const routeSource = fs.readFileSync(path.join(ROOT, routePath), 'utf8');
  if (!/withSessionAuth/u.test(routeSource)) {
    failures.push(
      `${routePath}: Registered app internal API routes must use the shared session auth wrapper.`
    );
  }
  if (!/allowAppSessionAuth:\s*true/u.test(routeSource)) {
    failures.push(
      `${routePath}: Registered app internal API routes must opt into Tuturuuu app-session auth.`
    );
  }
}

const rewiseNewChatRouteSource = fs.readFileSync(
  path.join(ROOT, 'apps/rewise/src/app/api/ai/chat/google/new/route.ts'),
  'utf8'
);

if (
  !/resolveGatewayAuth/u.test(rewiseNewChatRouteSource) ||
  !/targetApp:\s*['"]rewise['"]/u.test(rewiseNewChatRouteSource)
) {
  failures.push(
    'apps/rewise/src/app/api/ai/chat/google/new/route.ts: Rewise chat creation must verify app-session tokens for target app rewise.'
  );
}

if (failures.length > 0) {
  console.error('Internal app auth guard failed:');
  for (const failure of failures) {
    console.error(`- ${failure}`);
  }
  process.exit(1);
}

console.log('Registered app sources use Tuturuuu app-session auth.');
