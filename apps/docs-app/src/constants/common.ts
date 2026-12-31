import { localDevAppUrls } from '@tuturuuu/start-bridge/local-app-urls';
import { resolveInternalAppUrl } from '@tuturuuu/utils/app-url';
import { docsAppDeploymentProfile } from '../../cloudflare/profile';

const profile = docsAppDeploymentProfile(
  process.env.VITE_DOCS_APP_NATIVE_PROFILE
);
// Undefined in every build, which uses the profile's addresses.
const local = localDevAppUrls('docs-app');
const origin = local?.appUrl ?? `https://${profile.host}`;

export const BASE_URL = resolveInternalAppUrl({
  appName: 'docs-app',
  candidates: [origin],
  fallback: origin,
});

export const TTR_URL = local?.webUrl ?? profile.webOrigin;
