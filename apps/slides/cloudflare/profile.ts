export function slidesDeploymentProfile(profile = 'staging') {
  if (profile !== 'staging' && profile !== 'production') {
    throw new Error('Invalid Slides deployment profile');
  }
  const production = profile === 'production';
  return {
    worker: production ? 'tuturuuu-slides' : 'tuturuuu-slides-vite-staging',
    host: production ? 'slides.tuturuuu.com' : 'slides.tutur3u.com',
    webOrigin: production ? 'https://tuturuuu.com' : 'https://web.tutur3u.com',
    mountHosts: production ? ['tuturuuu.com'] : [],
  };
}
