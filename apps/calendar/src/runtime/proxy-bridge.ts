import { runtimeAppBase } from '@tuturuuu/start-bridge/app-url';
import {
  type BridgeDispatch,
  defaultProxyMatches,
  dispatchThroughProxy,
  type NextProxy,
} from '@tuturuuu/start-bridge/proxy-bridge';
import { createProxyMatcher } from '@tuturuuu/start-bridge/proxy-matcher';
import {
  bridgeRequest,
  maybeBridgeRequest,
} from '@tuturuuu/start-bridge/request-context';
import { signedInLoaderTiming } from '@tuturuuu/utils/signed-in-loader-timing';
import { resolveTuturuuuWebAppUrl } from '@tuturuuu/utils/next-config';
import {
  type CalendarRequestContext,
  withCalendarRequest,
} from './request-context';
import { config as proxyConfig } from '../proxy';
import { requestInit } from './request-init';

/** The proxy's own `config.matcher`, evaluated like Next. */
export const proxyMatches = createProxyMatcher(
  proxyConfig.matcher,
  defaultProxyMatches
);

export function dispatchThroughCalendarProxy({
  request,
  alwaysProxy = false,
  proxy,
  dispatch,
  waitUntil,
  cloudflare,
  telemetry,
}: {
  request: Request;
  /** Run `proxy` for every request; server functions set it. */
  alwaysProxy?: boolean;
  proxy: NextProxy;
  dispatch: BridgeDispatch;
  waitUntil: (work: Promise<unknown>) => void;
  cloudflare?: CalendarRequestContext['cloudflare'];
  telemetry?: CalendarRequestContext['telemetry'];
}) {
  const enter = <T>(forwarded: Request, run: () => T) => {
    const context = bridgeRequest();
    return withCalendarRequest(
      {
        request: forwarded,
        responseHeaders: context.responseHeaders,
        waitUntil,
        cloudflare,
        telemetry,
        appBase: context.appBase,
        nonce: context.nonce,
      },
      run
    );
  };
  return dispatchThroughProxy({
    request,
    nonce: maybeBridgeRequest()?.nonce,
    waitUntil,
    cloudflare,
    matches: alwaysProxy ? () => true : proxyMatches,
    basePath: runtimeAppBase(),
    requestInit,
    rewriteOrigins: [resolveTuturuuuWebAppUrl()],
    proxy: (forwarded) =>
      enter(forwarded, () => {
        const context = bridgeRequest();
        return signedInLoaderTiming(
          context.request,
          context.responseHeaders
        ).measure('proxy', () => proxy(forwarded));
      }),
    dispatch: (forwarded) => enter(forwarded, () => dispatch(forwarded)),
  });
}
