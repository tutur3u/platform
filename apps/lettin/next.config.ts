import { initOpenNextCloudflareForDev } from '@opennextjs/cloudflare';
import {
  createTuturuuuNextConfig,
  createTuturuuuWebWorkspaceApiRewrites,
  resolveTuturuuuWebAppUrl,
} from '@tuturuuu/utils/next-config';
import createNextIntlPlugin from 'next-intl/plugin';

const web = resolveTuturuuuWebAppUrl();
const nextConfig = createNextIntlPlugin()(
  createTuturuuuNextConfig({
    seoApp: 'lettin',
    // Locale canonicalization must inspect the original client URL.
    // Next's normalized proxy URL can synthesize a default-locale prefix.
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

// Next may load TypeScript configs through its CommonJS compiler in dev/CI.
// Await local bindings inside the supported async config factory, not at module scope.
export default async function configureLettin() {
  if (process.env.NODE_ENV === 'development') {
    await initOpenNextCloudflareForDev();
  }
  return nextConfig;
}
