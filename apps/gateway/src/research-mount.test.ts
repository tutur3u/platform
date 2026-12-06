import { afterEach, describe, expect, it, vi } from 'vitest';
import { ONE_ORIGIN_APP_BASE_PATHS } from '../../../packages/utils/src/app-mounts';
import { manifest } from './manifest';
import { withWebRest } from './web-rest.test-helper';
import { type CacheLike, createHandler, type Env } from './worker';

const emptyCache: CacheLike = {
  match: async () => undefined,
  put: async () => {},
};
const handler = () =>
  createHandler({ cache: () => emptyCache, now: () => 0, manifest });

const RESEARCH_ENTRIES = ['/research', '/research/*'];

/**
 * A gateway with every registered app mount listed and bound to a stub app
 * Worker, plus the Research mount as the cutover ships it, and the same
 * gateway without the Research mount, which is how main answers.
 */
function gatewayEnv(routing: string | undefined) {
  const bases = [
    ...new Set([...Object.values(ONE_ORIGIN_APP_BASE_PATHS), '/lms']),
  ].filter((base) => base !== '/research');
  const listed = bases.flatMap((base) => [base, `${base}/*`]);
  const apps = vi.fn(async () => new Response('app'));
  const research = vi.fn(async () => new Response('research'));
  const bindings = Object.fromEntries(
    bases.map((base) => [
      `MOUNT_${base.slice(1).replace(/-/gu, '_').toUpperCase()}`,
      { fetch: apps },
    ])
  );
  const shared = { PUBLIC_HOST: 'tuturuuu.com', ...withWebRest(), ...bindings };
  const env = {
    ...shared,
    GATEWAY_MOUNTED_PATHS: [...listed, ...RESEARCH_ENTRIES].join(','),
    MOUNT_RESEARCH: { fetch: research },
    ...(routing === undefined ? {} : { RESEARCH_ROUTING_ENABLED: routing }),
  } as unknown as Env;
  const mainEnv = {
    ...shared,
    GATEWAY_MOUNTED_PATHS: listed.join(','),
  } as unknown as Env;
  return { env, mainEnv, research };
}

function stubWeb() {
  const web = vi.fn(
    async (request: Request) =>
      new Response(`web ${new URL(request.url).pathname}`, {
        status: 404,
        headers: { 'x-origin': 'web' },
      })
  );
  vi.stubGlobal('fetch', web);
  return web;
}

afterEach(() => vi.unstubAllGlobals());

async function answer(url: string, env: Env, method = 'GET') {
  const response = await handler()(new Request(url, { method }), env);
  return {
    status: response.status,
    location: response.headers.get('location'),
    origin: response.headers.get('x-origin'),
    body: await response.text(),
  };
}

/** Off-state parity rows: every Research surface and its edge cases. */
export const OFF_STATE_PATHS = [
  'https://tuturuuu.com/research',
  'https://tuturuuu.com/research/',
  'https://tuturuuu.com/research/en/labs/lumen/home?x=1',
  'https://tuturuuu.com/research/login?next=%2Fresearch%2Fen',
  'https://tuturuuu.com/research/assets/index-abc.js',
  'https://tuturuuu.com/research/api/build-info',
  'https://tuturuuu.com/research/api/csp-report',
  'https://tuturuuu.com/Research',
  'https://tuturuuu.com/RESEARCH/x',
  'https://tuturuuu.com/research%2Fx',
  'https://tuturuuu.com/research.json',
  'https://tuturuuu.com/researchX',
  'https://research.tuturuuu.com/',
  'https://research.tuturuuu.com/x',
  'https://tuturuuu.com/en/labs/research',
  'https://tuturuuu.com/vi/labs/research/x',
];

describe('Research mount routing switch', () => {
  it.each(
    OFF_STATE_PATHS.flatMap((url) =>
      [undefined, 'false', 'TRUE', '1', ' true', ''].map(
        (routing) => [url, routing] as const
      )
    )
  )(
    'answers %s exactly as without the mount (switch %j), never touching the Research Worker',
    async (url, routing) => {
      const { env, mainEnv, research } = gatewayEnv(routing);
      stubWeb();
      const off = await answer(url, env);
      const main = await answer(url, mainEnv);
      expect(off).toEqual(main);
      expect(research).not.toHaveBeenCalled();
    }
  );

  it('keeps a CSP report POST off the Research Worker', async () => {
    const { env, mainEnv, research } = gatewayEnv(undefined);
    stubWeb();
    const url = 'https://tuturuuu.com/research/api/csp-report';
    expect(await answer(url, env, 'POST')).toEqual(
      await answer(url, mainEnv, 'POST')
    );
    expect(research).not.toHaveBeenCalled();
  });

  it.each([
    'https://tuturuuu.com/research',
    'https://tuturuuu.com/research/',
    'https://tuturuuu.com/research/login',
    'https://tuturuuu.com/research/api/build-info',
  ])(
    'dispatches %s to the Research Worker only when the switch is true',
    async (url) => {
      const { env, research } = gatewayEnv('true');
      const web = stubWeb();
      const response = await handler()(new Request(url), env);
      expect(response.headers.get('x-gateway-cache')).toBe('MOUNT');
      expect(research).toHaveBeenCalledTimes(1);
      expect(web).not.toHaveBeenCalled();
    }
  );
});
