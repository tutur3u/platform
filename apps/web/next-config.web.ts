import { publicWikiHeaders } from './src/lib/wiki/public-share-policy';
import type { NextConfig } from 'next';
import { resolveInternalAppUrl } from '@tuturuuu/utils/app-url';
import { getLocalInternalAppUrl } from '@tuturuuu/utils/internal-domains';
import {
  createTuturuuuNextConfig,
  isTuturuuuNextDeployedEnvironment,
  resolveTuturuuuInfrastructureAppUrl,
} from '@tuturuuu/utils/next-config';
import { openNextFamilyNextConfig } from './cloudflare/opennext/next-family-config';
import {
  CLI_LOGIN_PAGE_SECURITY_HEADERS,
  CLI_LOGIN_START_PATH,
} from './src/lib/auth/cli-login-page-headers';
import {
  DESKTOP_PAGE_HEADERS,
  DESKTOP_SIGN_IN_PATH,
} from './src/lib/auth/desktop-sign-in/page-headers';
import { nativeIntegrityFramablePaths } from './src/lib/native-integrity/frame-policy';
import { createUpskiiLiveClassPermissionRedirects } from './src/lib/integrations/upskii/live-class-permission-path';
import { createProductMarketingRedirects } from './src/lib/product-marketing-redirects';
import { createSatelliteApiRewrites } from './src/lib/satellite-api-rewrites';

/**
 * Build-specific inputs: the Next.js build discovers SEO paths and adds the
 * offline worker compiler; the vinext build reads the committed SEO route list
 * and has no Turbopack offline worker.
 */
export interface WebNextConfigInputs {
  publicSeoPaths: readonly string[];
  offlineConfig?: Partial<NextConfig>;
}

const INFRASTRUCTURE_APP_URL = resolveTuturuuuInfrastructureAppUrl();
const CALENDAR_APP_URL = resolveInternalAppUrl({
  appName: 'calendar',
  candidates: [
    process.env.CALENDAR_APP_URL,
    process.env.NEXT_PUBLIC_CALENDAR_APP_URL,
  ],
  fallback: isTuturuuuNextDeployedEnvironment()
    ? 'https://calendar.tuturuuu.com'
    : getLocalInternalAppUrl('calendar', 'http://localhost:7806'),
});
const isDockerStandaloneBuild = process.env.DOCKER_WEB_STANDALONE === '1';
const isNativeDockerStandaloneBuild =
  isDockerStandaloneBuild && process.env.DOCKER_WEB_NATIVE_BUILD === '1';
const authShellHeaders = [
  {
    key: 'Cache-Control',
    value: 'public, max-age=0, must-revalidate',
  },
  {
    key: 'CDN-Cache-Control',
    value: 'public, max-age=86400, stale-while-revalidate=604800',
  },
  {
    key: 'Vercel-CDN-Cache-Control',
    value: 'public, max-age=86400, stale-while-revalidate=604800',
  },
  {
    key: 'X-Robots-Tag',
    value: 'noindex, nofollow',
  },
];

const privateResponseHeaders = [
  { key: 'Cache-Control', value: 'private, no-store' },
  { key: 'CDN-Cache-Control', value: 'no-store' },
  { key: 'Vercel-CDN-Cache-Control', value: 'no-store' },
];
const privateAuthShellHeaders = [
  ...privateResponseHeaders,
  { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
];
// A Supabase or Web app session cookie: the locale layout then renders the
// session user, so the shell must never reach a shared cache. [\s\S] rather
// than `.` also spans U+2028/U+2029, which workerd passes through in header
// values and which `.` would stop at, hiding a session cookie behind it.
const SESSION_COOKIE_HEADER = [
  {
    type: 'header' as const,
    key: 'cookie',
    value:
      '(?:[\\s\\S]*;\\s*)?(?:sb-[A-Za-z0-9-]+-auth-token(?:\\.\\d+)?|tuturuuu_web_app_session(?:_refresh)?)=[\\s\\S]*',
  },
];

function parsePositiveIntegerEnv(name: string, fallback?: number) {
  const rawValue = process.env[name]?.trim();

  if (!rawValue) {
    return fallback;
  }

  const parsed = Number.parseInt(rawValue, 10);

  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer.`);
  }

  return parsed;
}

const staticPageGenerationTimeout = parsePositiveIntegerEnv(
  'DOCKER_WEB_STATIC_PAGE_GENERATION_TIMEOUT',
  isDockerStandaloneBuild ? 180 : undefined
);
const staticGenerationMaxConcurrency = parsePositiveIntegerEnv(
  'DOCKER_WEB_STATIC_GENERATION_MAX_CONCURRENCY',
  isDockerStandaloneBuild && !isNativeDockerStandaloneBuild ? 4 : undefined
);
const dockerNextBuildCpus = parsePositiveIntegerEnv(
  'DOCKER_WEB_NEXT_BUILD_CPUS',
  isDockerStandaloneBuild && !isNativeDockerStandaloneBuild ? 4 : undefined
);

/** Next.js configuration shared by the Next.js and vinext builds of apps/web. */
export function createWebNextConfig({
  publicSeoPaths,
  offlineConfig = {},
}: WebNextConfigInputs): NextConfig {
  return createTuturuuuNextConfig({
    seoApp: 'web',
    framablePathPatterns: nativeIntegrityFramablePaths,
    seoPublicPathPatterns: [
      ...publicSeoPaths.map((pathname) =>
        pathname.slice(1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      ),
      'changelog/[^/]+',
      // Standalone HTML route handlers are outside the page metadata scan.
      'home/new',
    ],
    ...offlineConfig,
    // Empty unless WEB_OPENNEXT_FAMILY selects a Cloudflare family build.
    ...openNextFamilyNextConfig(),
    ...(isDockerStandaloneBuild ? { output: 'standalone' } : {}),
    ...(staticPageGenerationTimeout ? { staticPageGenerationTimeout } : {}),
    outputFileTracingIncludes: offlineConfig.outputFileTracingIncludes,
    outputFileTracingRoot: offlineConfig.outputFileTracingRoot,
    reactCompiler: true,
    logging: {
      incomingRequests: { ignore: [/^\/(?:en\/|vi\/)?wiki\/s(?:\/|$)/] },
    },
    serverExternalPackages: [
      ...(offlineConfig.serverExternalPackages ?? []),
      // This optional adapter imports cloudflare:workers and must not enter the
      // Node server bundle. It is loaded only when explicitly selected at runtime.
      'chat-state-cloudflare-do',
    ],
    experimental: {
      authInterrupts: true,
      ...(offlineConfig.experimental ?? {}),
      // Vercel receives the gateway request on its private origin hostname.
      serverActions: { allowedOrigins: ['tuturuuu.com'] },
      // Reuse static route stages and shared shells across similar navigations.
      // Personalized runtime stages remain request-bound unless a segment opts in.
      cachedNavigations: true,
      ...(staticGenerationMaxConcurrency
        ? { staticGenerationMaxConcurrency }
        : {}),
      ...(dockerNextBuildCpus ? { cpus: dockerNextBuildCpus } : {}),
    },
    transpilePackages: [
      '@tuturuuu/ai',
      '@tuturuuu/auth',
      '@tuturuuu/ui',
      '@tuturuuu/types',
      '@tuturuuu/utils',
      '@tuturuuu/supabase',
      '@tuturuuu/microsoft',
      '@tuturuuu/google',
      '@tuturuuu/hive-ui',
      '@tuturuuu/internal-api',
      '@tuturuuu/inventory-core',
      '@tuturuuu/storage-core',
      '@tuturuuu/mind-ui',
      '@tuturuuu/offline',
      '@tuturuuu/realtime',
    ],
    images: {
      remotePatterns: [
        {
          protocol: 'https',
          hostname: 'models.dev',
        },
      ],
    },
    async redirects() {
      return [
        ...createProductMarketingRedirects(),
        ...createUpskiiLiveClassPermissionRedirects(),
      ];
    },
    async headers() {
      return [
        {
          source: '/media/field-guide/:font([a-z]+\\.[a-f0-9]{12}\\.woff2)',
          headers: [
            {
              key: 'Cache-Control',
              value: 'public, max-age=31536000, immutable',
            },
          ],
        },
        {
          source: '/api/v1/workspaces/:wsId/office/:path*',
          headers: privateResponseHeaders,
        },
        {
          source: '/.well-known/apple-app-site-association',
          headers: [{ key: 'Content-Type', value: 'application/json' }],
        },
        // Only locale-prefixed auth shells (`/en/login`, `/vi/login`) are
        // deterministic per URL and safe to share on the CDN when anonymous.
        // Unprefixed `/login` and `/add-account` negotiate locale from
        // `Cookie` / `Accept-Language`, so they stay private and unstored.
        // The private rule comes last for prefixed routes, so a runtime that
        // ignores has/missing entirely still serves private; a regex miss is
        // covered only by the pattern itself, which next.config.test.ts exercises.
        ...['/:locale(en|vi)/login', '/:locale(en|vi)/add-account'].flatMap(
          (source) => [
            {
              source,
              missing: SESSION_COOKIE_HEADER,
              headers: authShellHeaders,
            },
            {
              source,
              has: SESSION_COOKIE_HEADER,
              headers: privateAuthShellHeaders,
            },
          ]
        ),
        ...['/login', '/add-account'].map((source) => ({
          source,
          headers: privateAuthShellHeaders,
        })),
        ...[
          '/:locale(en|vi)?/wiki/:mode(s|p)/:path*',
          '/api/v1/wiki/share/exchange',
        ].map((source) => ({
          source,
          headers: Object.entries(publicWikiHeaders).map(([key, value]) => ({
            key,
            value,
          })),
        })),
        ...['/:locale?/sso/consent'].map((source) => ({
          source,
          headers: [
            { key: 'Cache-Control', value: 'no-store' },
            { key: 'CDN-Cache-Control', value: 'no-store' },
            { key: 'Vercel-CDN-Cache-Control', value: 'no-store' },
            // The decision and name forms need an exact Origin, and browsers
            // send `Origin: null` with a post under `no-referrer`. Other
            // origins still get no referrer, so the handle stays here.
            { key: 'Referrer-Policy', value: 'same-origin' },
            { key: 'X-Frame-Options', value: 'DENY' },
            {
              key: 'Content-Security-Policy',
              value:
                "frame-ancestors 'none'; form-action 'self'; base-uri 'self'",
            },
          ],
        })),
        {
          source: CLI_LOGIN_START_PATH,
          headers: CLI_LOGIN_PAGE_SECURITY_HEADERS,
        },
        {
          source: DESKTOP_SIGN_IN_PATH,
          headers: Object.entries(DESKTOP_PAGE_HEADERS).map(([key, value]) => ({
            key,
            value,
          })),
        },
      ];
    },
    async rewrites() {
      return {
        afterFiles: [],
        beforeFiles: createSatelliteApiRewrites({
          calendarAppOrigin: CALENDAR_APP_URL,
          infrastructureAppOrigin: INFRASTRUCTURE_APP_URL,
        }),
        fallback: [],
      };
    },
  });
}
