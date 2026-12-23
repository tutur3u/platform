// Answers downloads from one R2 bucket. It only reads, and logs nothing about visitors.
import { readRange } from './files.mjs';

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

/** Redirects to the file that a small stored file names. */
async function follow(file, bucket) {
  const pointer = await bucket.get(file.key);
  const location = pointer && file.follow(await pointer.text());
  if (!location) return refuse(503, { 'Retry-After': '60' });
  return new Response(null, {
    status: 302,
    headers: {
      'Cache-Control': file.cache,
      Location: location,
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

async function answer(request, bucket, prefix, describe) {
  const url = new URL(request.url);
  const file =
    url.protocol === 'https:' && url.pathname.startsWith(prefix)
      ? describe(url.pathname.slice(prefix.length))
      : null;
  if (!file) return refuse(404);
  if (request.method !== 'GET' && request.method !== 'HEAD')
    return refuse(405, { Allow: 'GET, HEAD' });
  if (file.follow) return follow(file, bucket);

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

/** Makes a Worker for the exact paths that `describe` knows below the prefix. */
export const serve = (prefix, describe, binding) => ({
  async fetch(request, env) {
    try {
      return await answer(request, env[binding], prefix, describe);
    } catch {
      return refuse(503, { 'Retry-After': '5' });
    }
  },
});
