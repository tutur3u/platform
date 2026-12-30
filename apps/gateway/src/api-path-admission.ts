import { createLocalWindowLimiter } from '../../../packages/utils/src/abuse-guard/local-cache';
import { WORKSPACE_HANDLE_REGEX } from '../../../packages/utils/src/workspace-handle-pattern';
import apiFamilies from './api-path-families.generated.json';

const families = new Set(apiFamilies);
/** Families the website has but the public address does not serve yet. */
export const UNSERVED_API_FAMILIES: ReadonlySet<string> = new Set(['hive']);
const NONE: ReadonlySet<string> = new Set();
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu;
// eslint-disable-next-line no-control-regex -- reject decoded C0 and C1 controls
const controls = /[\u0000-\u001f\u007f-\u009f]/u;
const maxSegmentLength = 2048;

export function invalidApiPath(
  pathname: string,
  unserved = NONE
): 400 | 404 | null {
  const prefix = /^\/+(?=api|%[0-9a-f]{2})/iu.exec(pathname)?.[0];
  if (!prefix) return null;

  const parts = pathname.slice(prefix.length).split('/');
  let apiV1 = false;
  try {
    if (decodeURIComponent(parts[0] ?? '').toLowerCase() !== 'api') {
      return null;
    }
    const rawVersion = parts[1] ?? '';
    apiV1 = /^(?:v|%76|%56)(?:1|%31)/iu.test(rawVersion);
    const version = decodeURIComponent(rawVersion).toLowerCase();
    if (version !== 'v1') {
      return /^v1[^a-z0-9]/u.test(version) ? 400 : null;
    }
    if (prefix.length !== 1) return 400;

    const decoded: string[] = [];
    const apiSegments = parts.slice(2);
    if (apiSegments.at(-1) === '') apiSegments.pop();
    for (const part of apiSegments) {
      // A Unicode character can take up to four percent-encoded UTF-8 bytes.
      if (!part || part.length > maxSegmentLength * 12) return 400;
      const value = decodeURIComponent(part);
      if (
        value.length > maxSegmentLength ||
        controls.test(value) ||
        value.toLowerCase().includes('[object')
      ) {
        return 400;
      }
      decoded.push(value);
    }

    const [family, second, third, fourth] = decoded;
    const name = family?.toLowerCase();
    if (!name || !families.has(name) || unserved.has(name)) return 404;
    const workspaceId =
      name === 'workspaces'
        ? second
        : name === 'users' &&
            second?.toLowerCase() === 'me' &&
            third?.toLowerCase() === 'workspaces'
          ? fourth
          : undefined;
    if (
      workspaceId !== undefined &&
      !uuid.test(workspaceId) &&
      !WORKSPACE_HANDLE_REGEX.test(workspaceId.toLowerCase())
    ) {
      return 400;
    }
    return null;
  } catch {
    // Scope malformed percent escapes to the API prefix.
    return apiV1 ? 400 : null;
  }
}

const bodies = {
  400: JSON.stringify({ error: 'Invalid API path' }),
  404: JSON.stringify({ error: 'API family not found' }),
  429: JSON.stringify({ error: 'Too many invalid API requests' }),
};

export function createApiPathAdmission(now = Date.now, unserved = NONE) {
  const limiter = createLocalWindowLimiter();
  return (request: Request, pathname = new URL(request.url).pathname) => {
    const invalid = invalidApiPath(pathname, unserved);
    if (invalid === null) return null;
    const denied = limiter.hit(
      [
        {
          key: request.headers.get('cf-connecting-ip')?.slice(0, 64) ?? '',
          limit: 120,
          windowMs: 60_000,
        },
      ],
      now()
    );
    const status = denied ? 429 : invalid;
    return new Response(request.method === 'HEAD' ? null : bodies[status], {
      status,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      },
    });
  };
}

export function withApiPathAdmission<Env, Context>(handler: {
  fetch(request: Request, env: Env, ctx: Context): Response | Promise<Response>;
}) {
  const admit = createApiPathAdmission();
  return Object.assign<typeof handler, typeof handler>(Object.create(handler), {
    fetch(request: Request, env: Env, ctx: Context) {
      return admit(request) ?? handler.fetch(request, env, ctx);
    },
  });
}
