/**
 * Whether this code runs inside the local Vite dev server. The value is a
 * compile-time constant of `startBridgeDevServerPlugin`: `true` only for
 * `vp dev`, `false` in every build and preview, whatever `NODE_ENV`, the mode
 * or a binding says. Code built without the plugin has no constant and counts
 * as built.
 *
 * No relative runtime imports: app configs load this module with Node's type
 * stripping.
 */
declare const __START_BRIDGE_DEV_SERVER__: boolean | undefined;

export function isLocalDevServer(): boolean {
  return (
    typeof __START_BRIDGE_DEV_SERVER__ === 'boolean' &&
    __START_BRIDGE_DEV_SERVER__ === true
  );
}

/** `localhost`, `*.localhost` (portless names) and the loopback addresses. */
export function isLoopbackHostname(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '127.0.0.1' ||
    host === '[::1]'
  );
}

/** A plain-HTTP loopback address, on any port, of the running dev server. */
export function isLocalDevUrl(url: URL): boolean {
  return (
    isLocalDevServer() &&
    url.protocol === 'http:' &&
    isLoopbackHostname(url.hostname)
  );
}
