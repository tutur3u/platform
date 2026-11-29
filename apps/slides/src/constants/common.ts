import { resolveInternalAppUrl } from '@tuturuuu/utils/app-url';
import { slidesDeploymentProfile } from '../../cloudflare/profile';

const profile = slidesDeploymentProfile(process.env.VITE_SLIDES_NATIVE_PROFILE);
const origin = `https://${profile.host}`;

export const BASE_URL = resolveInternalAppUrl({
  appName: 'slides',
  candidates: [origin],
  fallback: origin,
});

export const TTR_URL = profile.webOrigin;
