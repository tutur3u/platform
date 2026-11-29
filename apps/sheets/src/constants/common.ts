import { resolveInternalAppUrl } from '@tuturuuu/utils/app-url';
import { sheetsDeploymentProfile } from '../../cloudflare/profile';

const profile = sheetsDeploymentProfile(process.env.VITE_SHEETS_NATIVE_PROFILE);
const origin = `https://${profile.host}`;

export const BASE_URL = resolveInternalAppUrl({
  appName: 'sheets',
  candidates: [origin],
  fallback: origin,
});

export const TTR_URL = profile.webOrigin;
