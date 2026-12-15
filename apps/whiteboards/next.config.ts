import {
  createTuturuuuNextConfig,
  createTuturuuuWebApiV1Rewrites,
  createTuturuuuWebWorkspaceApiRewrites,
  resolveTuturuuuWebAppUrl,
} from '@tuturuuu/utils/next-config';
import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin();
const WEB_APP_URL = resolveTuturuuuWebAppUrl();

const LOCAL_V1_ROUTES = [
  '/api/v1/workspaces/:wsId/ai/credits',
  '/api/v1/workspaces/:wsId/avatar',
  '/api/v1/workspaces/:wsId/avatar/upload-url',
];

const nextConfig = createTuturuuuNextConfig({
  seoApp: 'whiteboards',
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'tuturuuu.com',
      },
    ],
  },
  async rewrites() {
    return {
      beforeFiles: [
        ...createTuturuuuWebWorkspaceApiRewrites(WEB_APP_URL),
        ...createTuturuuuWebApiV1Rewrites(WEB_APP_URL, LOCAL_V1_ROUTES),
        // Three-segment Web APIs would otherwise match the board page.
        {
          source: '/api/ai/:operation(chat|chatgpt|executions|generate|mind)',
          destination: `${WEB_APP_URL}/api/ai/:operation`,
        },
        {
          source:
            '/api/auth/:operation(callback|dev-login|dev-session|generate-app-tokens|me)',
          destination: `${WEB_APP_URL}/api/auth/:operation`,
        },
        {
          source: '/api/cli/sessions',
          destination: `${WEB_APP_URL}/api/cli/sessions`,
        },
        {
          source:
            '/api/cron/:job(process-immediate-notifications|process-notification-batches|process-post-email-queue|process-report-automation|process-topic-announcement-queue)',
          destination: `${WEB_APP_URL}/api/cron/:job`,
        },
        {
          source: '/api/email/unsubscribe',
          destination: `${WEB_APP_URL}/api/email/unsubscribe`,
        },
        {
          source: '/api/invite/:code',
          destination: `${WEB_APP_URL}/api/invite/:code`,
        },
        {
          source: '/api/notifications/send-immediate',
          destination: `${WEB_APP_URL}/api/notifications/send-immediate`,
        },
        {
          source: '/api/reports/upload-url',
          destination: `${WEB_APP_URL}/api/reports/upload-url`,
        },
        {
          source: '/api/time-tracking/export',
          destination: `${WEB_APP_URL}/api/time-tracking/export`,
        },
        {
          source: '/api/trpc/:trpc',
          destination: `${WEB_APP_URL}/api/trpc/:trpc`,
        },
        {
          source: '/api/users/search',
          destination: `${WEB_APP_URL}/api/users/search`,
        },
      ],
      afterFiles: [],
      // Fallback rewrites only apply when no local route matches,
      // so Whiteboards' existing auth routes still work.
      // Everything else is proxied to the central web app.
      fallback: [
        {
          source: '/api/:path*',
          destination: `${WEB_APP_URL}/api/:path*`,
        },
      ],
    };
  },
});

export default withNextIntl(nextConfig);
