import { RUNTIME_HEADER } from '@tuturuuu/start-bridge/canary';
import {
  contentSecurityPolicy,
  WASM_COMPILE_SOURCE,
} from '@tuturuuu/start-bridge/csp';
import { createRootResponsePolicy } from '@tuturuuu/start-bridge/response-policy';
import { defineBridgeAppConfig } from '@tuturuuu/start-bridge/start/app-config';

import { parleyDeploymentProfile } from './cloudflare/profile.ts';

const profile = parleyDeploymentProfile(process.env.VITE_PARLEY_NATIVE_PROFILE);
const applyResponsePolicy = createRootResponsePolicy({
  seo: 'noindex, nofollow, nosnippet',
});

export default defineBridgeAppConfig({
  csp: (nonce) =>
    contentSecurityPolicy(nonce, { extraScriptSources: [WASM_COMPILE_SOURCE] }),
  webApiOrigin: () => profile.webOrigin,
  mounts: {
    rootHosts: [profile.host],
    mountHosts: profile.mountHosts,
    basePath: '/parley',
    isolation: { ownedCookies: ['NEXT_LOCALE'] },
    unknownHost: 'reject',
    proxyAllMountedPaths: true,
  },
  worker: { workersDev: false },
  wrapResponse(response, context) {
    const secured = applyResponsePolicy(response, context);
    if (secured.status !== 101) secured.headers.set(RUNTIME_HEADER, 'native');
    return secured;
  },
});
