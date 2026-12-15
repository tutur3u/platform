import {
  createTuturuuuNextConfig,
  createTuturuuuWebWorkspaceApiRewrites,
  resolveTuturuuuWebAppUrl,
} from '@tuturuuu/utils/next-config';
import createNextIntlPlugin from 'next-intl/plugin';
import { resolveCmsWebAppUrl } from './src/lib/resolve-web-app-url';

const withNextIntl = createNextIntlPlugin();

// Apply CMS's self-origin exclusions before selecting the shared Web origin.
const WEB_APP_URL = resolveTuturuuuWebAppUrl({
  env: { INTERNAL_WEB_API_ORIGIN: resolveCmsWebAppUrl() },
});

const nextConfig = createTuturuuuNextConfig({
  seoApp: 'cms',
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
        {
          source: '/api/ai/chat',
          destination: `${WEB_APP_URL}/api/ai/chat`,
        },
      ],
      afterFiles: [],
      // Fallback rewrites only apply when no local route matches,
      // so cms's local API routes can remain empty.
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
