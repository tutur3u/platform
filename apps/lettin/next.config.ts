import {
  createTuturuuuNextConfig,
  createTuturuuuWebWorkspaceApiRewrites,
  resolveTuturuuuWebAppUrl,
} from '@tuturuuu/utils/next-config';
import createNextIntlPlugin from 'next-intl/plugin';

const web = resolveTuturuuuWebAppUrl();

export default createNextIntlPlugin()(
  createTuturuuuNextConfig({
    seoApp: 'lettin',
    // Locale canonicalization must inspect the original client URL.
    skipProxyUrlNormalize: true,
    async rewrites() {
      return {
        beforeFiles: [],
        afterFiles: createTuturuuuWebWorkspaceApiRewrites(web),
        fallback: [
          {
            // Public wiki share exchange is scoped to Web's canonical origin.
            source: '/api/:path((?!v1/wiki/share/exchange/?$).+)?',
            destination: `${web}/api/:path*`,
          },
        ],
      };
    },
  })
);
