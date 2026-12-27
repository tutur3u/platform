import { LumenError } from '../errors';

export interface RouteRequest {
  project?: string;
  params: Record<string, string>;
  query: URLSearchParams;
  /** The parsed JSON body. Only defined for POST, PUT and PATCH. */
  body: Record<string, unknown>;
  /** Aborts when the client goes away. */
  signal?: AbortSignal;
}

export interface Route {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** For example `/api/collections/:id`. */
  path: string;
  optionalBody?: boolean;
  bodyLimit?: number;
  handle: (request: RouteRequest) => unknown | Promise<unknown>;
}

function matchPath(pattern: string, pathname: string) {
  const expected = pattern.split('/');
  const actual = pathname.split('/');
  if (expected.length !== actual.length) return null;
  const params: Record<string, string> = {};
  for (let index = 0; index < expected.length; index += 1) {
    const part = expected[index] as string;
    const given = actual[index] as string;
    if (part.startsWith(':') && given) params[part.slice(1)] = given;
    else if (part !== given) return null;
  }
  return params;
}

export const DEFAULT_BODY_LIMIT = 1024 * 1024;

async function boundedJson(request: Request, limit: number) {
  const length = request.headers.get('content-length');
  if (length !== null) {
    if (Number(length) > limit) throw new LumenError('request_too_large', 413);
    return request.json();
  }
  if (!request.body) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        void reader.cancel().catch(() => {});
        throw new LumenError('request_too_large', 413);
      }
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } finally {
    reader.releaseLock();
  }
}

async function readBody(request: Request, route: Route): Promise<Record<string, unknown>> {
  if (!['POST', 'PUT', 'PATCH'].includes(request.method)) return {};
  if (route.optionalBody && (!request.body || request.headers.get('content-length') === '0')) return {};
  if (!request.headers.get('content-type')?.startsWith('application/json')) {
    throw new LumenError('invalid_request', 415);
  }
  const body = await boundedJson(request, route.bodyLimit ?? DEFAULT_BODY_LIMIT).catch((error) => {
    if (error instanceof LumenError) throw error;
    return null;
  });
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new LumenError('invalid_request');
  }
  return body as Record<string, unknown>;
}

export async function dispatch(routes: Route[], request: Request): Promise<unknown> {
  const url = new URL(request.url);
  for (const route of routes) {
    if (route.method !== request.method) continue;
    const params = matchPath(route.path, url.pathname);
    if (!params) continue;
    return route.handle({ project: request.headers.get('x-lumen-project') ?? undefined, params, query: url.searchParams, body: await readBody(request, route), signal: request.signal });
  }
  throw new LumenError('not_found', 404);
}
