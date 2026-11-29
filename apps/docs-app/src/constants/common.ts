import { resolveInternalAppUrl } from '@tuturuuu/utils/app-url';
import { docsAppDeploymentProfile } from '../../cloudflare/profile';

const profile = docsAppDeploymentProfile(
  process.env.VITE_DOCS_APP_NATIVE_PROFILE
);
const origin = `https://${profile.host}`;

export const BASE_URL = resolveInternalAppUrl({
  appName: 'docs-app',
  candidates: [origin],
  fallback: origin,
});

export const TTR_URL = profile.webOrigin;
