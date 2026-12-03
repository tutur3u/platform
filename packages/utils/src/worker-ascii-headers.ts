const ASCII_HEADER = /^[\t\u0020-\u007e]*$/u;
const GEO_NAME_HEADERS = [
  'cf-ipcity',
  'cf-region',
  'x-middleware-request-cf-ipcity',
  'x-middleware-request-cf-region',
];

export function asciiHeaderValue(value: string): string {
  const folded = value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/gu, 'd')
    .replace(/Đ/gu, 'D');
  let ascii = '';
  for (const char of folded) {
    const code = char.charCodeAt(0);
    if (code === 0x09 || (code >= 0x20 && code <= 0x7e)) ascii += char;
  }
  return ascii;
}

/**
 * Fold Cloudflare city and region names to avoid Workers' Node compatibility
 * warning. Use "unknown" when no ASCII text remains. Copy the request only
 * when an allowlisted value needs folding.
 */
export function requestWithAsciiHeaders(request: Request): Request {
  const original = request.headers;
  let headers: Headers | undefined;
  for (let index = 0; index < GEO_NAME_HEADERS.length; index++) {
    const name = GEO_NAME_HEADERS[index]!;
    const value = original.get(name);
    if (value === null || ASCII_HEADER.test(value)) continue;
    headers ??= new Headers(original);
    headers.set(name, asciiHeaderValue(value).trim() || 'unknown');
  }
  return headers ? new Request(request, { headers }) : request;
}
