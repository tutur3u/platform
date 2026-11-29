import { RUNTIME_HEADER } from '@tuturuuu/start-bridge/canary';
import { defaultContentSecurityPolicy } from '@tuturuuu/start-bridge/csp';
import { createRootResponsePolicy } from '@tuturuuu/start-bridge/response-policy';
import { defineBridgeAppConfig } from '@tuturuuu/start-bridge/start/app-config';

import { docsAppDeploymentProfile } from './cloudflare/profile.ts';

const profile = docsAppDeploymentProfile(
  process.env.VITE_DOCS_APP_NATIVE_PROFILE
);
const applyResponsePolicy = createRootResponsePolicy({
  seo: 'noindex, nofollow, nosnippet',
});

export default defineBridgeAppConfig({
  csp: defaultContentSecurityPolicy,
  webApiOrigin: () => profile.webOrigin,
  mounts: {
    rootHosts: [profile.host],
    mountHosts: profile.mountHosts,
    basePath: '/docs',
    isolation: { ownedCookies: ['NEXT_LOCALE'] },
    proxyAllMountedPaths: true,
    unknownHost: 'reject',
  },
  worker: { workersDev: false },
  wrapResponse(response, context) {
    const secured = applyResponsePolicy(response, context);
    if (secured.status !== 101) secured.headers.set(RUNTIME_HEADER, 'native');
    return secured;
  },
});
