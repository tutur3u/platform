import { localDevAppUrls } from '@tuturuuu/start-bridge/local-app-urls';
import { resolveInternalAppUrl } from '@tuturuuu/utils/app-url';
import { sheetsDeploymentProfile } from '../../cloudflare/profile';

const profile = sheetsDeploymentProfile(process.env.VITE_SHEETS_NATIVE_PROFILE);
// Undefined in every build, which uses the profile's addresses.
const local = localDevAppUrls('sheets');
const origin = local?.appUrl ?? `https://${profile.host}`;

export const BASE_URL = resolveInternalAppUrl({
  appName: 'sheets',
  candidates: [origin],
  fallback: origin,
});

export const TTR_URL = local?.webUrl ?? profile.webOrigin;
