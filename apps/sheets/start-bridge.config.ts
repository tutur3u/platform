import { RUNTIME_HEADER } from '@tuturuuu/start-bridge/canary';
import { defaultContentSecurityPolicy } from '@tuturuuu/start-bridge/csp';
import { createRootResponsePolicy } from '@tuturuuu/start-bridge/response-policy';
import { defineBridgeAppConfig } from '@tuturuuu/start-bridge/start/app-config';

import { sheetsDeploymentProfile } from './cloudflare/profile.ts';

const profile = sheetsDeploymentProfile(process.env.VITE_SHEETS_NATIVE_PROFILE);
const applyResponsePolicy = createRootResponsePolicy({
  seo: 'noindex, nofollow, nosnippet',
});

export default defineBridgeAppConfig({
  csp: defaultContentSecurityPolicy,
  webApiOrigin: () => profile.webOrigin,
  mounts: {
    rootHosts: [profile.host],
    mountHosts: profile.mountHosts,
    basePath: '/sheets',
    isolation: { ownedCookies: ['NEXT_LOCALE'] },
    unknownHost: 'reject',
    // Every page and endpoint relies on the proxy for the apex session.
    proxyAllMountedPaths: true,
  },
  worker: { workersDev: false },
  wrapResponse(response, context) {
    const secured = applyResponsePolicy(response, context);
    if (secured.status !== 101) secured.headers.set(RUNTIME_HEADER, 'native');
    return secured;
  },
});
