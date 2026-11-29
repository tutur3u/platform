export function sheetsDeploymentProfile(profile = 'staging') {
  if (profile !== 'staging' && profile !== 'production') {
    throw new Error('Invalid Sheets deployment profile');
  }
  const production = profile === 'production';
  return {
    worker: production ? 'tuturuuu-sheets' : 'tuturuuu-sheets-vite-staging',
    host: production ? 'sheets.tuturuuu.com' : 'sheets.tutur3u.com',
    webOrigin: production ? 'https://tuturuuu.com' : 'https://web.tutur3u.com',
    mountHosts: production ? ['tuturuuu.com'] : [],
  };
}
