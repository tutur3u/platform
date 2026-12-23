export function webpackAppEnvironment(env) {
  return { ...env, NEXT_WEBPACK_BUILD: '1' };
}

/** Web runs in Next dev; Lettin, a Vite Worker, runs its own E2E server. */
export function appLaunch(app, port, env) {
  if (app === 'lettin')
    return { tool: 'node', args: ['cloudflare/e2e-serve.mjs', 'serve'], env };
  return {
    tool: 'bun',
    args: [
      'x',
      '--no-install',
      'next',
      'dev',
      '--webpack',
      '--hostname',
      '127.0.0.1',
      '-p',
      String(port),
    ],
    env: webpackAppEnvironment(env),
  };
}
