/**
 * Whether this is the loopback build of `e2e-serve.mjs`. Only an explicit
 * staging build may ask for it; anything else stops the build.
 */
export function e2eLoopbackBuild(env) {
  const flag = env.VITE_LETTIN_E2E_LOOPBACK;
  if (flag === undefined) return false;
  if (flag !== '1' || env.VITE_LETTIN_NATIVE_PROFILE !== 'staging') {
    throw new Error(
      'VITE_LETTIN_E2E_LOOPBACK=1 requires VITE_LETTIN_NATIVE_PROFILE=staging'
    );
  }
  return true;
}

export function deploymentProfile(value = 'staging') {
  if (!['staging', 'production'].includes(value)) {
    throw new Error('Unknown lettin native profile');
  }
  const production = value === 'production';
  return {
    name: production ? 'tuturuuu-lettin' : 'tuturuuu-lettin-vite-staging',
    vars: {
      NEXT_PUBLIC_APP_URL: 'https://lettin.tuturuuu.com',
      NEXT_PUBLIC_WEB_APP_URL: 'https://tuturuuu.com',
      TUTURUUU_NOINDEX: production ? '0' : '1',
    },
  };
}
