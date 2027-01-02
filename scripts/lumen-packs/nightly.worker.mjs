import { describeNightly, NIGHTLY } from './nightly.mjs';
import { servePublication } from './publication-state.mjs';
import { serve } from './serve.mjs';

const files = serve(NIGHTLY, describeNightly, 'NIGHTLY');
const origin = 'https://tuturuuu.com';

// The website's download page offers Nightly in its own tab.
const pages = new Map(
  [
    [NIGHTLY, '/download?channel=nightly'],
    [NIGHTLY + 'vi/', '/vi/download?channel=nightly'],
  ].flatMap(([path, page]) => [
    [path, origin + page],
    [path.slice(0, -1), origin + page],
  ])
);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.origin !== origin || url.search || url.hash)
      return new Response(null, {
        status: 404,
        headers: { 'Cache-Control': 'no-store' },
      });
    const part = {
      [NIGHTLY + 'latest.json']: 'latest',
      [NIGHTLY + 'latest/releases.json']: 'feed',
      [NIGHTLY + 'history.json']: 'history',
    }[url.pathname];
    if (part) {
      const response = await servePublication(
        request,
        env.NIGHTLY,
        'com.tuturuuu.desktop.nightly',
        part
      );
      if (response) return response;
    }
    const page = pages.get(url.pathname);
    if (!page) return files.fetch(request, env);
    if (!['GET', 'HEAD'].includes(request.method))
      return new Response(null, {
        status: 405,
        headers: { Allow: 'GET, HEAD', 'Cache-Control': 'no-store' },
      });
    return new Response(null, {
      status: 302,
      headers: { 'Cache-Control': 'no-store', Location: page },
    });
  },
};
