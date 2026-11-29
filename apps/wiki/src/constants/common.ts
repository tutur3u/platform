import { resolveInternalAppUrl } from '@tuturuuu/utils/app-url';
import { wikiDeploymentProfile } from '../../cloudflare/profile';

const profile = wikiDeploymentProfile(process.env.VITE_WIKI_NATIVE_PROFILE);
const origin = `https://${profile.host}`;

export const BASE_URL = resolveInternalAppUrl({
  appName: 'wiki',
  candidates: [origin],
  fallback: origin,
});

export const TTR_URL = profile.webOrigin;
