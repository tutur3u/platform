import { APP_BASE_GLOBAL, runtimeAppBase, withAppBase } from '../core/app-url';
import { requestNonce, trustedTypesBootstrap } from '../core/csp';
import {
  SPECULATION_RULES_TEXT,
  SPECULATION_SCRIPT_ATTRIBUTE,
  speculationRulesEnabled,
} from '../core/speculation-rules';
import {
  isProxySessionRejection,
  markProxySessionRejection,
} from './session-expired';

export {
  appPath,
  appRelativePathname,
  appUrl,
  runtimeAppBase,
  withAppBase,
} from '../core/app-url';
export { createNonce, requestNonce } from '../core/csp';

/** @deprecated Use `runtimeAppBase`; kept for the v0 export surface. */
export const appBasePath = runtimeAppBase;

/** TanStack Router `basepath` for the current request or document. */
export function routerBasepath(): string {
  return runtimeAppBase() || '/';
}

/**
 * Head script that hands the request's base to the browser before
 * hydration. Add it first in the root route `head().scripts`.
 */
export function appBaseHeadScript(
  basePath = runtimeAppBase(),
  nonce = requestNonce()
) {
  const value = JSON.stringify(basePath).replace(/</gu, '\\u003c');
  return {
    children: `globalThis.${APP_BASE_GLOBAL}=${value};`,
    ...(nonce ? { nonce } : {}),
  };
}

/**
 * Head scripts with the shared Speculation Rules: hovering an app-launcher
 * link for another app prefetches that app's document. Spread it after the
 * app-base (and Trusted Types) head scripts. Empty while the app's
 * `TUTURUUU_SPECULATION_RULES` is `off`.
 */
export function speculationRulesHeadScripts(nonce = requestNonce()) {
  if (!speculationRulesEnabled()) return [];
  return [
    {
      type: 'speculationrules',
      [SPECULATION_SCRIPT_ATTRIBUTE]: '',
      children: SPECULATION_RULES_TEXT,
      ...(nonce ? { nonce } : {}),
    },
  ];
}

function sendServerFn(input: RequestInfo | URL, init?: RequestInit) {
  if (typeof input === 'string') return fetch(withAppBase(input), init);
  if (input instanceof URL) {
    const url = new URL(input);
    url.pathname = withAppBase(url.pathname);
    return fetch(url, init);
  }
  return fetch(input, init);
}

/**
 * `createStart({ serverFns: { fetch } })`: sends compiled server-function
 * URLs (`/_serverFn/...`) through the mounted base in the browser.
 *
 * A 401 the app proxy writes in front of a server function (the sign-in
 * session ended) is not a Start response: Start hands its JSON body to the
 * caller as the result. In the browser that body is marked (see
 * session-expired.ts) so the page loader can tell a session end from page
 * data instead of rendering the 500 status page.
 */
// Cast, not annotated: runtimes that add members to `fetch` (Bun's
// `preconnect`) would otherwise reject a plain function.
export const bridgeServerFnFetch = (async (
  input: RequestInfo | URL,
  init?: RequestInit
) => {
  const response = await sendServerFn(input, init);
  if (typeof window !== 'undefined' && isProxySessionRejection(response))
    return markProxySessionRejection(response);
  return response;
}) as typeof fetch;

/**
 * Head script that registers the document's Trusted Types `default` policy.
 * Add it directly after `appBaseHeadScript()` and before every other script
 * when the app's CSP requires Trusted Types: the policy reads the app base.
 */
export function trustedTypesHeadScript(
  nonce = requestNonce(),
  scriptUrls: readonly string[] = []
) {
  return {
    children: trustedTypesBootstrap(scriptUrls),
    ...(nonce ? { nonce } : {}),
  };
}
