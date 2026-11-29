import { defaultContentSecurityPolicy } from '@tuturuuu/start-bridge/csp';
import { createRootResponsePolicy } from '@tuturuuu/start-bridge/response-policy';
import { defineBridgeAppConfig } from '@tuturuuu/start-bridge/start/app-config';

import { wikiDeploymentProfile } from './cloudflare/profile.ts';

const profile = wikiDeploymentProfile(process.env.VITE_WIKI_NATIVE_PROFILE);

export default defineBridgeAppConfig({
  csp: defaultContentSecurityPolicy,
  webApiOrigin: () => profile.webOrigin,
  mounts: {
    rootHosts: [profile.host],
    mountHosts: profile.mountHosts,
    basePath: '/wiki',
    isolation: { ownedCookies: ['NEXT_LOCALE'] },
    unknownHost: 'reject',
  },
  worker: { workersDev: false },
  wrapResponse: createRootResponsePolicy({
    seo: 'noindex, nofollow, nosnippet',
  }),
});
