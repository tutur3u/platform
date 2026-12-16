export function deploymentProfile(value = 'staging') {
  if (!['staging', 'production'].includes(value)) {
    throw new Error('Unknown workspace native profile');
  }
  const production = value === 'production';
  return {
    name: production ? 'tuturuuu-workspace' : 'tuturuuu-workspace-vite-staging',
    vars: production
      ? {
          INTERNAL_WEB_API_ORIGIN: 'https://tuturuuu.com',
          NEXT_PUBLIC_APP_URL: 'https://workspace.tuturuuu.com',
          NEXT_PUBLIC_WEB_APP_URL: 'https://tuturuuu.com',
          TUTURUUU_NOINDEX: '1',
        }
      : { TUTURUUU_NOINDEX: '1' },
  };
}
