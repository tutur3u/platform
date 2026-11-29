import { defaultContentSecurityPolicy } from '@tuturuuu/start-bridge/csp';
import { createRootResponsePolicy } from '@tuturuuu/start-bridge/response-policy';
import { defineBridgeAppConfig } from '@tuturuuu/start-bridge/start/app-config';

import { docsAppDeploymentProfile } from './cloudflare/profile.ts';

const profile = docsAppDeploymentProfile(
  process.env.VITE_DOCS_APP_NATIVE_PROFILE
);

export default defineBridgeAppConfig({
  csp: defaultContentSecurityPolicy,
  webApiOrigin: () => profile.webOrigin,
  mounts: {
    rootHosts: [profile.host],
    mountHosts: profile.mountHosts,
    basePath: '/docs',
    isolation: { ownedCookies: ['NEXT_LOCALE'] },
    unknownHost: 'reject',
  },
  worker: { workersDev: false },
  wrapResponse: createRootResponsePolicy({
    seo: 'noindex, nofollow, nosnippet',
  }),
});
