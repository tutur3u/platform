import { getOfflineTurbopackConfig } from '@tuturuuu/offline/config';
import {
  createTuturuuuNextConfig,
  createTuturuuuWebApiV1Rewrites,
  createTuturuuuWebWorkspaceApiRewrites,
  resolveTuturuuuWebAppUrl,
} from '@tuturuuu/utils/next-config';
import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin();
const WEB_APP_URL = resolveTuturuuuWebAppUrl();
const LOCAL_V1_ROUTES: readonly string[] = [];

const nextConfig = createTuturuuuNextConfig({
  seoApp: 'workspace',
  ...getOfflineTurbopackConfig(),
  transpilePackages: ['@tuturuuu/ui'],
  images: {
    remotePatterns: [{ protocol: 'https', hostname: 'tuturuuu.com' }],
  },
  async rewrites() {
    return {
      beforeFiles: [
        ...createTuturuuuWebWorkspaceApiRewrites(WEB_APP_URL),
        ...createTuturuuuWebApiV1Rewrites(WEB_APP_URL, LOCAL_V1_ROUTES),
        {
          source:
            '/api/:wsId((?!v1(?:/|$))[^/]+)/crawlers/:operation(domains|list|uncrawled)',
          destination: `${WEB_APP_URL}/api/:wsId/crawlers/:operation`,
        },
      ],
      afterFiles: [],
      // Unversioned Web requests without a local match use this fallback.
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
