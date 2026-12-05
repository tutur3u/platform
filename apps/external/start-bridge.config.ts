// App-owned start-bridge Worker options for external: the codemod created this
// file and never overwrites it. See "Worker options" in
// apps/docs/build/devops/start-bridge-codemod.mdx.
import {
  appRobots,
  createRootResponsePolicy,
} from '@tuturuuu/start-bridge/response-policy';
import { defineBridgeAppConfig } from '@tuturuuu/start-bridge/start/app-config';
import { deploymentProfile } from './cloudflare/deployment-profile';

const profile = deploymentProfile(
  import.meta.env?.VITE_EXTERNAL_NATIVE_PROFILE ??
    process.env.VITE_EXTERNAL_NATIVE_PROFILE
);

export default defineBridgeAppConfig({
  mounts: {
    rootHosts: ['external.tuturuuu.com'],
    mountHosts: profile.mountHosts,
    // Sessionless on the apex: the Worker strips every cookie and the
    // Authorization header before routing (cloudflare/mounted-boundary.ts),
    // and isolation drops any Set-Cookie a mounted response carries.
    isolation: { ownedCookies: [] },
    unknownHost: 'reject',
  },
  worker: { workersDev: false },
  // Robots (the app's seo-policy.json allowlist on its canonical host),
  // framing, sniffing, referrer and private caching on every response; only
  // GET/HEAD static files keep their own caching.
  wrapResponse: createRootResponsePolicy({ seo: appRobots }),
});
