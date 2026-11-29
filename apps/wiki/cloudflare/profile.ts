export function wikiDeploymentProfile(profile = 'staging') {
  if (profile !== 'staging' && profile !== 'production') {
    throw new Error('Invalid Wiki deployment profile');
  }
  const production = profile === 'production';
  return {
    worker: production ? 'tuturuuu-wiki' : 'tuturuuu-wiki-vite-staging',
    host: production ? 'wiki.tuturuuu.com' : 'wiki.tutur3u.com',
    webOrigin: production ? 'https://tuturuuu.com' : 'https://web.tutur3u.com',
    mountHosts: production ? ['tuturuuu.com'] : [],
  };
}
