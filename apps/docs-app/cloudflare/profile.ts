export function docsAppDeploymentProfile(profile = 'staging') {
  if (profile !== 'staging' && profile !== 'production') {
    throw new Error('Invalid Docs deployment profile');
  }
  const production = profile === 'production';
  return {
    worker: production ? 'tuturuuu-docs-app' : 'tuturuuu-docs-app-vite-staging',
    host: production ? 'docs-app.tuturuuu.com' : 'docs-app.tutur3u.com',
    webOrigin: production ? 'https://tuturuuu.com' : 'https://web.tutur3u.com',
    mountHosts: production ? ['tuturuuu.com'] : [],
  };
}
