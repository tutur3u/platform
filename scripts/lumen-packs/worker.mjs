// Serves Lumen's demo packs from R2 at https://tuturuuu.com/lumen/packs/.
// It only reads, answers exact paths, and logs nothing about visitors.
import { describe, PREFIX, readRange } from './files.mjs';

const refuse = (status, headers = {}) =>
  new Response(null, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...headers,
    },
  });

const unchanged = (header, etag) =>
  header
    ?.split(',')
    .some((item) => ['*', etag].includes(item.trim().replace(/^W\//u, '')));

async function answer(request, bucket) {
  const url = new URL(request.url);
  const file =
    url.protocol === 'https:' && url.pathname.startsWith(PREFIX)
      ? describe(url.pathname.slice(PREFIX.length))
      : null;
  if (!file) return refuse(404);
  if (request.method !== 'GET' && request.method !== 'HEAD')
    return refuse(405, { Allow: 'GET, HEAD' });

  const found = await bucket.head(file.key);
  if (!found) return refuse(404);
  const { httpEtag: etag, size } = found;
  const headers = {
    'Accept-Ranges': 'bytes',
    'Cache-Control': file.cache,
    ETag: etag,
    'X-Content-Type-Options': 'nosniff',
  };
  if (unchanged(request.headers.get('If-None-Match'), etag))
    return new Response(null, { status: 304, headers });
  headers['Content-Type'] = file.type;
  if (request.method === 'HEAD')
    return new Response(null, {
      headers: { ...headers, 'Content-Length': String(size) },
    });

  const ifRange = request.headers.get('If-Range');
  const range =
    ifRange === null || ifRange.trim() === etag
      ? readRange(request.headers.get('Range'), size)
      : null;
  if (range === false)
    return refuse(416, { 'Content-Range': `bytes */${size}` });
  // The size and ETag above must belong to the bytes that are sent.
  const object = await bucket.get(file.key, {
    onlyIf: { etagMatches: found.etag },
    ...(range ? { range } : {}),
  });
  if (!object?.body) return refuse(503, { 'Retry-After': '1' });
  headers['Content-Length'] = String(range ? range.length : size);
  if (range)
    headers['Content-Range'] =
      `bytes ${range.offset}-${range.offset + range.length - 1}/${size}`;
  return new Response(object.body, { status: range ? 206 : 200, headers });
}

export default {
  async fetch(request, env) {
    try {
      return await answer(request, env.PACKS);
    } catch {
      return refuse(503, { 'Retry-After': '5' });
    }
  },
};
