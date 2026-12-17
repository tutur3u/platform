// App-owned start-bridge Worker options for git: the codemod created this
// file and never overwrites it. See "Worker options" in
// apps/docs/build/devops/start-bridge-codemod.mdx.
import {
  appRobots,
  createRootResponsePolicy,
} from '@tuturuuu/start-bridge/response-policy';
import {
  defineBridgeAppConfig,
  withDocumentSecurity,
} from '@tuturuuu/start-bridge/start/app-config';
import { CENTRAL_WEB_ORIGIN } from './src/constants/central-web-origin.mjs';

export default defineBridgeAppConfig(
  withDocumentSecurity('git', {
    webApiOrigin: () => CENTRAL_WEB_ORIGIN,
    refuseWebApiRedirects: true,
    mounts: {
      rootHosts: ['git.tuturuuu.com'],
      mountHosts:
        import.meta.env?.VITE_GIT_NATIVE_PROFILE === 'production'
          ? ['tuturuuu.com']
          : [],
      basePath: '/git',
      isolation: {
        ownedCookies: [
          'NEXT_LOCALE',
          'sidebar-collapsed',
          'sidebar-behavior',
          'sidebar-behavior-updated-at',
        ],
      },
      unknownHost: 'reject',
    },
    worker: { workersDev: false },
    // Robots (the app's seo-policy.json allowlist on its canonical host),
    // framing, sniffing, referrer and private caching on every response; only
    // GET/HEAD static files keep their own caching.
    wrapResponse: createRootResponsePolicy({ seo: appRobots }),
  })
);
