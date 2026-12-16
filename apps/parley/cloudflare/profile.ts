export function parleyDeploymentProfile(profile = 'staging') {
  if (profile !== 'staging' && profile !== 'production') {
    throw new Error('Invalid Parley deployment profile');
  }
  const production = profile === 'production';
  return {
    worker: production ? 'tuturuuu-parley' : 'tuturuuu-parley-vite-staging',
    host: production ? 'parley.tuturuuu.com' : 'parley.tutur3u.com',
    webOrigin: production ? 'https://tuturuuu.com' : 'https://web.tutur3u.com',
    mountHosts: production ? ['tuturuuu.com'] : [],
  };
}
