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
    // Browsers may still have a permanent redirect to the slashless page.
    const english =
      url.pathname === NIGHTLY || url.pathname === NIGHTLY.slice(0, -1);
    if (
      english ||
      url.pathname === NIGHTLY + 'vi/' ||
      url.pathname === NIGHTLY + 'vi'
    ) {
      if (!['GET', 'HEAD'].includes(request.method))
        return new Response(null, {
          status: 405,
          headers: { Allow: 'GET, HEAD', 'Cache-Control': 'no-store' },
        });
      return page(request, env.NIGHTLY, english ? 'en' : 'vi');
    }
    return files.fetch(request, env);
  },
};
