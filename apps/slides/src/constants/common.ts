import { localDevAppUrls } from '@tuturuuu/start-bridge/local-app-urls';
import { resolveInternalAppUrl } from '@tuturuuu/utils/app-url';
import { slidesDeploymentProfile } from '../../cloudflare/profile';

const profile = slidesDeploymentProfile(process.env.VITE_SLIDES_NATIVE_PROFILE);
// Undefined in every build, which uses the profile's addresses.
const local = localDevAppUrls('slides');
const origin = local?.appUrl ?? `https://${profile.host}`;

export const BASE_URL = resolveInternalAppUrl({
  appName: 'slides',
  candidates: [origin],
  fallback: origin,
});

export const TTR_URL = local?.webUrl ?? profile.webOrigin;
