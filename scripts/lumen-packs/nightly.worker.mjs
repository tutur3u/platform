import { page } from './nightly-page.mjs';
import { describeNightly, NIGHTLY } from './nightly.mjs';
import { serve } from './serve.mjs';

const files = serve(NIGHTLY, describeNightly, 'NIGHTLY');
const origin = 'https://tuturuuu.com';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.origin !== origin || url.search || url.hash)
      return new Response(null, {
        status: 404,
        headers: { 'Cache-Control': 'no-store' },
      });
    if (
      url.pathname === NIGHTLY.slice(0, -1) &&
      ['GET', 'HEAD'].includes(request.method)
    )
      return Response.redirect(origin + NIGHTLY, 307);
    if (url.pathname === NIGHTLY || url.pathname === NIGHTLY + 'vi/') {
      if (!['GET', 'HEAD'].includes(request.method))
        return new Response(null, {
          status: 405,
          headers: { Allow: 'GET, HEAD', 'Cache-Control': 'no-store' },
        });
      return page(request, env.NIGHTLY, url.pathname === NIGHTLY ? 'en' : 'vi');
    }
    return files.fetch(request, env);
  },
};
