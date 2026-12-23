// desktop.tuturuuu.com: the address to which macOS hands the end of a sign-in
// in the browser, for Tuturuuu Desktop only. The browser passes the return to
// the app and never loads it here. Apple reads the one file below to know which
// app may ask for this address. Nothing else is served, stored or logged.
const HOST = 'desktop.tuturuuu.com';
const FILE = `https://${HOST}/.well-known/apple-app-site-association`;
const BODY = JSON.stringify({
  webcredentials: { apps: ['8H6TTBD6T8.com.tuturuuu.desktop'] },
});
// A return that a browser did load carries a one-time code in its address.
const PRIVATE = {
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};

export default {
  /** @param {Request} request */
  fetch(request) {
    const read = request.method === 'GET' || request.method === 'HEAD';
    if (!read || request.url !== FILE) {
      return new Response(null, {
        status: 404,
        headers: { ...PRIVATE, 'Cache-Control': 'no-store' },
      });
    }
    return new Response(request.method === 'HEAD' ? null : BODY, {
      headers: {
        ...PRIVATE,
        'Cache-Control': 'public, max-age=3600',
        'Content-Type': 'application/json',
      },
    });
  },
};
