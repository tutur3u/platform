import { expect, it, vi } from 'vitest';
import {
  type BridgeHandlerOptions,
  createBridgeHandler,
} from '../start/handler';
import type { NextProxy } from './proxy-bridge';

type FetchContext = { waitUntil(work: Promise<unknown>): void };
export type AppRedirectBridge = BridgeHandlerOptions<unknown, FetchContext>;
export type AppRedirectFetch = (
  request: Request,
  env: Record<string, never>,
  ctx: FetchContext
) => Promise<Response>;

/** The status the app itself answers with when its proxy lets a request pass. */
const APP = 299;

/**
 * The redirects an app's own `proxy.ts` may answer with, run through the
 * Worker's request handler with a stand-in for the app behind it. `page` is a
 * page that asks a signed-out visitor to sign in; leave it out for an app
 * without one. An app whose Worker builds its handler differently passes that
 * as `createHandler`.
 *
 * Each case compares the bridge's answer with the one the proxy gave: a
 * redirect must become the refusal named here, and any other answer must
 * arrive unchanged.
 */
export function defineAppRedirectTests({
  proxy,
  origin,
  page,
  createHandler = (bridge) => createBridgeHandler(bridge),
}: {
  proxy: (request: never) => unknown;
  origin: string;
  page?: string;
  createHandler?: (bridge: AppRedirectBridge) => AppRedirectFetch;
}) {
  const send = async (path: string, init?: RequestInit) => {
    const log = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const answers: Response[] = [];
    const app = async () => new Response('app', { status: APP });
    const handle = createHandler({
      start: { fetch: app },
      forwardApi: app,
      assets: () => undefined,
      centralApiOrigin: () => 'https://tuturuuu.com',
      proxy: (async (request) => {
        const answer = (await proxy(request as never)) as Response;
        answers.push(answer);
        return answer;
      }) as NextProxy,
    });
    try {
      const response = await handle(
        new Request(`${origin}${path}`, init),
        {},
        { waitUntil: () => {} }
      );
      return { answer: answers[0], response };
    } finally {
      log.mockRestore();
    }
  };
  /** The bridge's status for what the proxy answered; `refusal` replaces a redirect. */
  const expectedStatus = (answer: Response | undefined, refusal: number) => {
    if (
      !answer ||
      answer.headers.has('x-middleware-next') ||
      answer.headers.has('x-middleware-rewrite')
    )
      return APP;
    return answer.headers.has('location') && answer.status !== 303
      ? refusal
      : answer.status;
  };
  const signedOutPage = page ?? '/page';

  it.each([
    ['GET', '/en/api/build-info', 404],
    ['GET', '/vi/api/v1/private', 404],
    ['POST', '/en/api/v1/private', 404],
    ['GET', '/en/_serverFn/page', 404],
    ['GET', '/api/v1/private', 401],
    ['POST', '/api/v1/private', 401],
  ])(`never redirects %s ${origin}%s`, async (method, path, refusal) => {
    const { answer, response } = await send(path, { method });
    expect(response.headers.get('location')).toBeNull();
    expect(response.status).toBe(
      answer?.status === 303 ? refusal : expectedStatus(answer, refusal)
    );
  });

  it.each([
    ['/en', 405],
    [`/en${signedOutPage}`, 405],
    [signedOutPage, 401],
  ])(`never replays a form sent to ${origin}%s`, async (path, refusal) => {
    const { answer, response } = await send(path, { method: 'POST' });
    expect(response.status).toBe(expectedStatus(answer, refusal));
    if (response.status === 405)
      expect(response.headers.get('allow')).toBe('GET, HEAD');
  });

  if (page)
    it(`still sends a signed-out visitor of ${origin} to sign in`, async () => {
      const { response } = await send(page, {
        headers: { accept: 'text/html' },
      });
      expect(response.status).toBe(307);
      expect(response.headers.get('location')).toContain('/login');
    });
}
