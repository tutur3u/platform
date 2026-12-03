const ASCII_HEADER = /^[\t\u0020-\u007e]*$/u;

/**
 * HTTP header values are ASCII. Workers' Node compatibility layer warns, once
 * per request, when Cloudflare's Vietnamese city and region headers are not.
 * Folding to ASCII keeps the geographic hint and drops that warning.
 */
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

/** The same request when every header value is already ASCII. */
export function requestWithAsciiHeaders(request: Request): Request {
  const headers = new Headers();
  let changed = false;
  for (const [key, value] of request.headers) {
    if (ASCII_HEADER.test(value)) {
      headers.append(key, value);
      continue;
    }
    changed = true;
    const ascii = asciiHeaderValue(value);
    if (ascii) headers.append(key, ascii);
  }
  if (!changed) return request;
  return new Request(request, { headers });
}
