export function getServerRuntime(): 'cloudflare-worker' | 'node' | undefined {
  // Workerd exposes this runtime-owned user agent with nodejs_compat enabled.
  const userAgent = globalThis.navigator?.userAgent;
  if (userAgent === 'Cloudflare-Workers') return 'cloudflare-worker';
  if (userAgent?.startsWith('Node.js/')) return 'node';
  return undefined;
}
