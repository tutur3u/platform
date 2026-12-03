const MAX_GEO_NAME_BYTES = 128;
const PRINTABLE_ASCII = /^[\u0020-\u007e]*$/u;
const GEO_NAME_CONTROLS = /[\p{Cc}\p{Cf}]/u;
const utf8Encoder = new TextEncoder();
const GEO_NAME_HEADERS = [
  'cf-ipcity',
  'cf-region',
  'x-middleware-request-cf-ipcity',
  'x-middleware-request-cf-region',
];

export function asciiHeaderValue(value: string): string {
  if (
    value.length > MAX_GEO_NAME_BYTES ||
    GEO_NAME_CONTROLS.test(value) ||
    utf8Encoder.encode(value).byteLength > MAX_GEO_NAME_BYTES
  ) {
    return 'unknown';
  }
  const folded = value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/gu, 'd')
    .replace(/Đ/gu, 'D');
  let ascii = '';
  for (const char of folded) {
    const code = char.charCodeAt(0);
    if (code >= 0x20 && code <= 0x7e) ascii += char;
  }
  const name = ascii.trim();
  return name && name.length <= MAX_GEO_NAME_BYTES ? name : 'unknown';
}

/**
 * Fold Cloudflare city and region names to avoid Workers' Node compatibility
 * warning. Use "unknown" for values over 128 UTF-8 bytes, values containing
 * control characters, or names that fold to empty. Copy the request only
 * when an allowlisted value needs rewriting.
 */
export function requestWithAsciiHeaders(request: Request): Request {
  const original = request.headers;
  let headers: Headers | undefined;
  for (let index = 0; index < GEO_NAME_HEADERS.length; index++) {
    const name = GEO_NAME_HEADERS[index]!;
    const value = original.get(name);
    if (
      value === null ||
      (value.length <= MAX_GEO_NAME_BYTES && PRINTABLE_ASCII.test(value))
    ) {
      continue;
    }
    headers ??= new Headers(original);
    headers.set(name, asciiHeaderValue(value));
  }
  return headers ? new Request(request, { headers }) : request;
}
