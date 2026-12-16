export const PRODUCTION_VARS = Object.freeze({
  TUTURUUU_NOINDEX: '0',
  NODE_ENV: 'production',
  TUTURUUU_REQUIRE_SECRETS: '1',
  NEXT_PUBLIC_APP_URL: 'https://track.tuturuuu.com',
  NEXT_PUBLIC_WEB_APP_URL: 'https://tuturuuu.com',
});

export function deploymentProfile(value = 'staging') {
  if (!['staging', 'production'].includes(value)) {
    throw new Error('Unknown track native profile');
  }
  const production = value === 'production';
  return {
    name: production ? 'tuturuuu-track' : 'tuturuuu-track-vite-staging',
    vars: production ? { ...PRODUCTION_VARS } : { TUTURUUU_NOINDEX: '1' },
  };
}
