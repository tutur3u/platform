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
