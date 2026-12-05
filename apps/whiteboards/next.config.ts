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
