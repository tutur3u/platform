// Serves Tuturuuu for Mac at https://tuturuuu.com/desktop/download/.
import {
  DESKTOP,
  describeDesktop,
  newestFile,
  newestVersion,
} from './desktop.mjs';
import { LATEST } from './downloads.mjs';
import { serve } from './serve.mjs';

const BINDING = 'DESKTOP';
const files = serve(DESKTOP, describeDesktop, BINDING);

const say = (method, status, type, text, headers = {}) =>
  new Response(method === 'HEAD' ? null : text, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'Content-Type': type,
      'X-Content-Type-Options': 'nosniff',
      ...headers,
    },
  });

/** Sends a file of the newest version itself, not a redirect to it. */
async function newest(request, env, name) {
  const { method } = request;
  const text = 'text/plain; charset=utf-8';
  try {
    const pointer = await env[BINDING].get(LATEST.key);
    if (!pointer)
      return say(
        method,
        404,
        text,
        'There is no public version of Tuturuuu for Mac yet.\nTuturuuu cho Mac chưa có phiên bản công khai.\n'
      );
    const version = newestVersion(await pointer.text());
    if (!version) throw new Error('latest.json names no version');
    const file = {
      ...describeDesktop(`${version}/${name}`),
      cache: LATEST.cache,
    };
    return serve(DESKTOP, () => file, BINDING).fetch(request, env);
  } catch {
    return say(method, 503, text, '', { 'Retry-After': '60' });
  }
}

export default {
  async fetch(request, env) {
    const { pathname, protocol } = new URL(request.url);
    const path =
      protocol === 'https:' && pathname.startsWith(DESKTOP)
        ? pathname.slice(DESKTOP.length)
        : '';
    const name = newestFile(path);
    if (name) return newest(request, env, name);
    const response = await files.fetch(request, env);
    return path === 'latest.json' && response.status === 404
      ? say(request.method, 200, LATEST.type, '{"version":null}')
      : response;
  },
};
