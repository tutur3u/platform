// desktop.tuturuuu.com: the address to which macOS hands the end of a sign-in
// in the browser, for Tuturuuu Desktop only. The app's sign-in window passes the
// return to the app and never loads it here. An ordinary browser does load it,
// for example after someone was sent a prepared link. It gets a fixed page that
// never reads or shows the address. Apple reads the one file below to know which
// app may ask for this address. Nothing else is served, stored or logged.
const HOST = 'desktop.tuturuuu.com';
const FILE = `https://${HOST}/.well-known/apple-app-site-association`;
const PAGE = `https://${HOST}/signed-in`;
const BODY = JSON.stringify({
  webcredentials: { apps: ['8H6TTBD6T8.com.tuturuuu.desktop'] },
});
// The address holds a sign-in code, so the page warns against sharing it.
const HTML = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<meta name="color-scheme" content="light dark">
<title>Tuturuuu</title>
<h1>Go back to the Tuturuuu app</h1>
<p>Never share this page’s address. If someone asked you for it, close this page.</p>
<div lang="vi">
<h2>Hãy quay lại ứng dụng Tuturuuu</h2>
<p>Đừng bao giờ chia sẻ địa chỉ của trang này. Nếu có người hỏi bạn địa chỉ này, hãy đóng trang.</p>
</div>
</html>
`;
// A return that a browser did load carries a one-time code in its address.
const PRIVATE = {
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};

export default {
  /** @param {Request} request */
  fetch(request) {
    const read = request.method === 'GET' || request.method === 'HEAD';
    // The exact address, whatever follows a "?". That part is never looked at.
    if (read && request.url.split('?', 1)[0] === PAGE) {
      return new Response(request.method === 'HEAD' ? null : HTML, {
        headers: {
          ...PRIVATE,
          'Cache-Control': 'no-store',
          'Content-Security-Policy':
            "default-src 'none'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'",
          'Content-Type': 'text/html; charset=utf-8',
        },
      });
    }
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
